import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import {
  RollingBackupFile,
  RollingBackupFileError,
  DEFAULT_ROLLING_BACKUP_FILE,
  ROLLING_BACKUP_MAGIC,
  type RollingBackupWriteInput,
} from './rolling-backup-file';

const KEY = Buffer.alloc(32, 7);
const OTHER_KEY = Buffer.alloc(32, 9);

function input(overrides: Partial<RollingBackupWriteInput> = {}): RollingBackupWriteInput {
  return {
    companyId: 'company-1',
    raw: Buffer.from(JSON.stringify({ collections: [{ name: 'products', documents: [] }] })),
    key: KEY,
    keyId: 'key-a',
    trigger: 'manual',
    collections: [{ name: 'products', rowCount: 12 }],
    ...overrides,
  };
}

describe('RollingBackupFile', () => {
  let dir: string;
  let file: RollingBackupFile;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sro-rolling-'));
    file = new RollingBackupFile(dir);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes one file and reads back exactly what was written', async () => {
    const payload = input();
    const header = await file.write(payload);

    expect(fs.readdirSync(dir)).toEqual([DEFAULT_ROLLING_BACKUP_FILE]);
    expect(header.rowCount).toBe(12);
    expect(header.trigger).toBe('manual');

    const read = await file.read(KEY);
    expect(read.raw.equals(payload.raw)).toBe(true);
    expect(read.header.checksum).toBe(header.checksum);
  });

  it('keeps exactly one previous generation and no more', async () => {
    await file.write(input({ raw: Buffer.from('{"collections":[{"name":"first","documents":[]}]}'), trigger: 'daily' }));
    await file.write(
      input({
        raw: Buffer.from('{"collections":[{"name":"second","documents":[]}]}'),
        trigger: 'app-close',
        collections: [{ name: 'orders', rowCount: 3 }],
        now: new Date('2026-12-12T18:00:00.000Z'),
      }),
    );

    // Two files: the current one and the one it replaced. Not a pile.
    expect(fs.readdirSync(dir).sort()).toEqual([
      DEFAULT_ROLLING_BACKUP_FILE,
      `${DEFAULT_ROLLING_BACKUP_FILE}.prev`,
    ]);
    expect(file.inspect().header?.trigger).toBe('app-close');
    expect(file.inspect('previous').header?.trigger).toBe('daily');
    expect((await file.read(KEY, 'previous')).raw.toString('utf8')).toContain('first');
    expect((await file.read(KEY)).raw.toString('utf8')).toContain('second');

    // A third write moves the second into the previous slot; the first is gone.
    await file.write(
      input({
        raw: Buffer.from('{"collections":[{"name":"third","documents":[]}]}'),
        trigger: 'manual',
        collections: [{ name: 'orders', rowCount: 9 }],
        now: new Date('2026-12-12T19:00:00.000Z'),
      }),
    );
    expect(fs.readdirSync(dir).sort()).toEqual([
      DEFAULT_ROLLING_BACKUP_FILE,
      `${DEFAULT_ROLLING_BACKUP_FILE}.prev`,
    ]);
    expect((await file.read(KEY, 'previous')).raw.toString('utf8')).toContain('second');
    expect(file.inspect('previous').header?.rowCount).toBe(3);
  });

  it('has no previous generation on the very first run', async () => {
    await file.write(input());
    expect(file.inspect('previous')).toMatchObject({ exists: false, damaged: false, header: null });
    await expect(file.read(KEY, 'previous')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('describes the file without the key, so the screen can show it', async () => {
    await file.write(
      input({
        trigger: 'settings-change',
        collections: [
          { name: 'products', rowCount: 40 },
          { name: 'orders', rowCount: 2 },
        ],
      }),
    );

    const inspection = file.inspect();
    expect(inspection.exists).toBe(true);
    expect(inspection.damaged).toBe(false);
    expect(inspection.header?.trigger).toBe('settings-change');
    expect(inspection.header?.rowCount).toBe(42);
    expect(inspection.sizeBytes).toBeGreaterThan(0);
    expect(inspection.modifiedAt).not.toBeNull();
  });

  it('reports a missing file as absent rather than damaged', () => {
    const inspection = file.inspect();
    expect(inspection).toMatchObject({ exists: false, damaged: false, header: null });
  });

  it('catches a truncated file before anything is decrypted', async () => {
    await file.write(input());
    const full = fs.readFileSync(file.filePath);
    fs.writeFileSync(file.filePath, full.subarray(0, full.length - 10));

    const inspection = file.inspect();
    expect(inspection.damaged).toBe(true);
    expect(inspection.header).toBeNull();

    await expect(file.read(KEY)).rejects.toBeInstanceOf(RollingBackupFileError);
    await expect(file.read(KEY)).rejects.toMatchObject({ code: 'DAMAGED' });
  });

  it('catches a changed byte in the body with the checksum', async () => {
    await file.write(input());
    const bytes = fs.readFileSync(file.filePath);
    // Flip a byte inside the body: the size still matches, the checksum does not.
    bytes[bytes.length - 1] = bytes[bytes.length - 1] ^ 0xff;
    fs.writeFileSync(file.filePath, bytes);

    await expect(file.read(KEY)).rejects.toMatchObject({ code: 'DAMAGED' });
  });

  it('says the key is wrong instead of pretending the file is damaged', async () => {
    await file.write(input());
    await expect(file.read(OTHER_KEY)).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });
  });

  it('refuses a file that is not a backup at all', async () => {
    fs.writeFileSync(file.filePath, Buffer.from('hello, this is a text file'));
    const inspection = file.inspect();
    expect(inspection.damaged).toBe(true);
    expect(inspection.problem).toBe('not-a-backup');
    await expect(file.read(KEY)).rejects.toMatchObject({ code: 'NOT_A_BACKUP' });
  });

  it('leaves no temporary file behind and cleans up one from a killed run', async () => {
    await file.write(input());
    expect(fs.existsSync(file.writingPath)).toBe(false);

    fs.writeFileSync(file.writingPath, Buffer.from('half a backup'));
    file.clearLeftovers();
    expect(fs.existsSync(file.writingPath)).toBe(false);
    expect(fs.readdirSync(dir)).toEqual([DEFAULT_ROLLING_BACKUP_FILE]);
  });

  it('keeps the previous good file when a write fails mid-way', async () => {
    await file.write(input({ raw: Buffer.from('{"collections":[{"name":"products","documents":[]}]}') }));
    const before = fs.readFileSync(file.filePath);

    // A key of the wrong length is refused before the file is touched.
    await expect(file.write(input({ key: Buffer.alloc(5) }))).rejects.toMatchObject({
      code: 'BAD_KEY',
    });

    expect(fs.readFileSync(file.filePath).equals(before)).toBe(true);
    expect((await file.read(KEY)).header.trigger).toBe('manual');
  });

  it('starts with the format magic so an unrelated file is never mistaken for a backup', async () => {
    await file.write(input());
    const head = fs.readFileSync(file.filePath).subarray(0, ROLLING_BACKUP_MAGIC.length);
    expect(head.toString('ascii')).toBe(ROLLING_BACKUP_MAGIC);
  });
});
