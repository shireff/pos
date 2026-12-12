import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CompanyRollingBackupStore, rollingBackupFilePath, rollingBackupFolder } from './rolling-backup';

/**
 * One file per shop, and no shop sharing another's file.
 *
 * The path rule is the whole safety property here: on the server every client is
 * in the same process, so a single shared path would have one client's backup
 * quietly replace another's.
 */
describe('where a rolling backup lives', () => {
  let root: string;
  const previous = process.env.BACKUP_DIR;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sro-backup-root-'));
    process.env.BACKUP_DIR = root;
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    if (previous === undefined) delete process.env.BACKUP_DIR;
    else process.env.BACKUP_DIR = previous;
  });

  it('puts the file in a folder named after the company', () => {
    expect(rollingBackupFolder('company-a')).toBe(path.join(root, 'clients', 'company-a'));
    expect(rollingBackupFilePath('company-a')).toBe(
      path.join(root, 'clients', 'company-a', 'shop-backup.posbak'),
    );
  });

  it('keeps two companies on one server from overwriting each other', async () => {
    const store = new CompanyRollingBackupStore();
    const key = Buffer.alloc(32, 3);

    await store.write({
      companyId: 'company-a',
      raw: Buffer.from('{"collections":[{"name":"products","documents":[1]}]}'),
      key,
      keyId: 'k',
      trigger: 'manual',
      collections: [{ name: 'products', rowCount: 1 }],
    });
    await store.write({
      companyId: 'company-b',
      raw: Buffer.from('{"collections":[{"name":"products","documents":[1,2,3]}]}'),
      key,
      keyId: 'k',
      trigger: 'manual',
      collections: [{ name: 'products', rowCount: 3 }],
    });

    expect(store.inspect('company-a').header?.rowCount).toBe(1);
    expect(store.inspect('company-b').header?.rowCount).toBe(3);

    const a = await store.read('company-a', key);
    const b = await store.read('company-b', key);
    expect(a.raw.toString('utf8')).not.toBe(b.raw.toString('utf8'));
  });
});
