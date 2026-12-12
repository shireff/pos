import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as zlib from 'zlib';
import { promisify } from 'util';
import type { BackupCollectionStat } from './backup-manifest';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

/**
 * The rolling backup: one file that is replaced, plus the one it replaced.
 *
 * A shop that backs up three times in one day should end up with a backup, not
 * three. So the file is overwritten in place, and the only thing that grows is
 * the run log, which is a few rows of text.
 *
 * Exactly one previous generation is kept (`shop-backup.posbak.prev`). Two files,
 * not a pile: enough that a mistake shipped in tonight's data still has
 * yesterday, and enough that a restore can be pointed at the older one. Keeping
 * it costs a hard link, not a copy, where the filesystem allows one.
 *
 * The container is self-describing so the restore screen can show what is in the
 * file without the key:
 *
 *   magic (8) | header length (4, big endian) | header JSON (utf8) | body
 *
 * The body is AES-256-GCM(gzip(snapshot)) as iv(12) | auth tag(16) | ciphertext.
 * The header carries the plain facts a person needs (when, why, how big, which
 * collections, how many rows) plus the SHA-256 of the body, so a truncated or
 * tampered file is caught before anything is decrypted or restored.
 */
export const ROLLING_BACKUP_MAGIC = 'SROSBK01';
export const ROLLING_BACKUP_FORMAT_VERSION = 1;
export const DEFAULT_ROLLING_BACKUP_FILE = 'shop-backup.posbak';
/** Which of the two files on disk a read or a restore means. */
export type BackupGeneration = 'current' | 'previous';

const HEADER_MAX_BYTES = 64 * 1024;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const ALGORITHM = 'aes-256-gcm';
const WRITING_SUFFIX = '.writing';
const PREVIOUS_SUFFIX = '.prev';

/**
 * Why a backup was written. Stored in the file and in the run log, so "when did
 * this file get written" always comes with "because of what".
 */
export type RollingBackupTrigger =
  | 'daily'
  | 'settings-change'
  | 'app-close'
  | 'manual'
  | 'catch-up'
  | 'restore';

export interface RollingBackupHeader {
  readonly formatVersion: number;
  /** ISO timestamp of when this file was written. */
  readonly createdAt: string;
  readonly trigger: RollingBackupTrigger;
  readonly companyId: string;
  readonly appVersion?: string;
  /** Id of the backup key used, so a rotated key is visible before decrypting. */
  readonly keyId: string;
  readonly collections: BackupCollectionStat[];
  readonly rowCount: number;
  readonly bodyLength: number;
  /** SHA-256 (hex) of the body as stored in the file. */
  readonly checksum: string;
  readonly encryption: 'aes-256-gcm';
}

export type RollingBackupFileProblem =
  | 'not-a-backup'
  | 'header-unreadable'
  | 'truncated'
  | 'body-checksum-mismatch';

export interface RollingBackupInspection {
  readonly exists: boolean;
  readonly sizeBytes: number;
  /** File modification time, ISO, or null when the file does not exist. */
  readonly modifiedAt: string | null;
  /** The header, when it could be read. Null when the file is missing or unreadable. */
  readonly header: RollingBackupHeader | null;
  /** True when the file exists but is not a usable backup. */
  readonly damaged: boolean;
  readonly problem?: RollingBackupFileProblem;
  /** A sentence for the person looking at the screen, when damaged. */
  readonly problemMessage?: string;
}

export type RollingBackupFileErrorCode =
  | 'NOT_FOUND'
  | 'NOT_A_BACKUP'
  | 'DAMAGED'
  | 'DECRYPT_FAILED'
  | 'BAD_KEY';

export class RollingBackupFileError extends Error {
  public constructor(
    public readonly code: RollingBackupFileErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RollingBackupFileError';
  }
}

export interface RollingBackupWriteInput {
  readonly companyId: string;
  /** Uncompressed snapshot bytes (what serializeSnapshot returns). */
  readonly raw: Buffer;
  /** 32-byte AES-256 key. */
  readonly key: Buffer;
  readonly keyId: string;
  readonly trigger: RollingBackupTrigger;
  readonly collections: BackupCollectionStat[];
  readonly appVersion?: string;
  readonly now?: Date;
}

function rowCountOf(collections: BackupCollectionStat[]): number {
  return collections.reduce((sum, collection) => sum + collection.rowCount, 0);
}

function encodeContainer(header: RollingBackupHeader, body: Buffer): Buffer {
  const headerJson = Buffer.from(JSON.stringify(header), 'utf8');
  const prefix = Buffer.alloc(ROLLING_BACKUP_MAGIC.length + 4);
  prefix.write(ROLLING_BACKUP_MAGIC, 0, 'ascii');
  prefix.writeUInt32BE(headerJson.length, ROLLING_BACKUP_MAGIC.length);
  return Buffer.concat([prefix, headerJson, body]);
}

/**
 * Reads the container's header and body out of a buffer, checking the shape
 * before anything is trusted: magic, header length, body length.
 */
function decodeContainer(buffer: Buffer): { header: RollingBackupHeader; body: Buffer } {
  const prefixLength = ROLLING_BACKUP_MAGIC.length + 4;
  if (buffer.length < prefixLength) {
    throw new RollingBackupFileError(
      'NOT_A_BACKUP',
      'This file is not a Smart Retail OS backup: it is too short to be one.',
    );
  }

  const magic = buffer.subarray(0, ROLLING_BACKUP_MAGIC.length).toString('ascii');
  if (magic !== ROLLING_BACKUP_MAGIC) {
    throw new RollingBackupFileError(
      'NOT_A_BACKUP',
      'This file is not a Smart Retail OS backup.',
    );
  }

  const headerLength = buffer.readUInt32BE(ROLLING_BACKUP_MAGIC.length);
  if (headerLength <= 0 || headerLength > HEADER_MAX_BYTES) {
    throw new RollingBackupFileError(
      'DAMAGED',
      'This backup file is damaged: its description could not be read.',
    );
  }

  const headerStart = prefixLength;
  const headerEnd = headerStart + headerLength;
  if (buffer.length < headerEnd) {
    throw new RollingBackupFileError(
      'DAMAGED',
      'This backup file is damaged: it stops in the middle of its description.',
    );
  }

  let header: RollingBackupHeader;
  try {
    header = JSON.parse(buffer.subarray(headerStart, headerEnd).toString('utf8')) as RollingBackupHeader;
  } catch {
    throw new RollingBackupFileError(
      'DAMAGED',
      'This backup file is damaged: its description could not be read.',
    );
  }

  if (header.formatVersion !== ROLLING_BACKUP_FORMAT_VERSION) {
    throw new RollingBackupFileError(
      'DAMAGED',
      `This backup was written in format ${header.formatVersion}, which this version of the program cannot read.`,
    );
  }

  const body = buffer.subarray(headerEnd);
  if (body.length !== header.bodyLength) {
    throw new RollingBackupFileError(
      'DAMAGED',
      'This backup file is damaged: it is shorter or longer than the size it records.',
    );
  }

  return { header, body };
}

/**
 * One rolling backup file on disk.
 *
 * Every write replaces the previous file atomically (write a sibling, fsync,
 * rename over the target), so a crash or a power cut during a backup leaves the
 * previous good file in place rather than a half-written one. That is also why
 * there is no second copy to keep in step.
 */
export class RollingBackupFile {
  private readonly directory: string;
  private readonly fileName: string;

  public constructor(directory: string, fileName: string = DEFAULT_ROLLING_BACKUP_FILE) {
    this.directory = directory;
    this.fileName = fileName;
  }

  public get filePath(): string {
    return path.join(this.directory, this.fileName);
  }

  /** The temporary sibling used while writing. Never a backup in its own right. */
  public get writingPath(): string {
    return `${this.filePath}${WRITING_SUFFIX}`;
  }

  /** The generation before the current one: the other file, not a third. */
  public get previousPath(): string {
    return `${this.filePath}${PREVIOUS_SUFFIX}`;
  }

  private pathFor(generation: BackupGeneration): string {
    return generation === 'previous' ? this.previousPath : this.filePath;
  }

  public async write(input: RollingBackupWriteInput): Promise<RollingBackupHeader> {
    if (input.key.length !== KEY_BYTES) {
      throw new RollingBackupFileError(
        'BAD_KEY',
        'The backup key must be exactly 32 bytes (AES-256).',
      );
    }

    const compressed = await gzip(input.raw);
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, input.key, iv);
    const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const body = Buffer.concat([iv, authTag, ciphertext]);

    const header: RollingBackupHeader = {
      formatVersion: ROLLING_BACKUP_FORMAT_VERSION,
      createdAt: (input.now ?? new Date()).toISOString(),
      trigger: input.trigger,
      companyId: input.companyId,
      appVersion: input.appVersion,
      keyId: input.keyId,
      collections: input.collections,
      rowCount: rowCountOf(input.collections),
      bodyLength: body.length,
      checksum: crypto.createHash('sha256').update(body).digest('hex'),
      encryption: ALGORITHM,
    };

    const container = encodeContainer(header, body);
    this.writeAtomically(container);
    return header;
  }

  /**
   * What is in the file, without the key. Used by the indicator and the restore
   * screen: a shop should be able to see when its last backup was even if the
   * key file is missing.
   */
  public inspect(generation: BackupGeneration = 'current'): RollingBackupInspection {
    const target = this.pathFor(generation);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(target);
    } catch {
      return { exists: false, sizeBytes: 0, modifiedAt: null, header: null, damaged: false };
    }

    const modifiedAt = stat.mtime.toISOString();
    let buffer: Buffer;
    try {
      buffer = fs.readFileSync(target);
    } catch {
      return {
        exists: true,
        sizeBytes: stat.size,
        modifiedAt,
        header: null,
        damaged: true,
        problem: 'header-unreadable',
        problemMessage: 'This backup file exists but could not be read. Check the disk, then take a new backup.',
      };
    }

    try {
      const { header } = decodeContainer(buffer);
      return { exists: true, sizeBytes: stat.size, modifiedAt, header, damaged: false };
    } catch (error) {
      const code = error instanceof RollingBackupFileError ? error.code : 'DAMAGED';
      const problem: RollingBackupFileProblem =
        code === 'NOT_A_BACKUP' ? 'not-a-backup' : 'truncated';
      return {
        exists: true,
        sizeBytes: stat.size,
        modifiedAt,
        header: null,
        damaged: true,
        problem,
        problemMessage:
          error instanceof Error
            ? error.message
            : 'This backup file is damaged and cannot be restored.',
      };
    }
  }

  /**
   * The snapshot inside the file, after the checksum and the authentication tag
   * both agree that the bytes are the bytes that were written.
   */
  public async read(
    key: Buffer,
    generation: BackupGeneration = 'current',
  ): Promise<{ header: RollingBackupHeader; raw: Buffer }> {
    if (key.length !== KEY_BYTES) {
      throw new RollingBackupFileError(
        'BAD_KEY',
        'The backup key must be exactly 32 bytes (AES-256).',
      );
    }
    const target = this.pathFor(generation);
    if (!fs.existsSync(target)) {
      throw new RollingBackupFileError(
        'NOT_FOUND',
        generation === 'previous'
          ? 'There is no previous backup file: this is the first one this shop has.'
          : 'There is no backup file to restore from yet.',
      );
    }

    const { header, body } = decodeContainer(fs.readFileSync(target));

    const actualChecksum = crypto.createHash('sha256').update(body).digest('hex');
    if (actualChecksum !== header.checksum) {
      throw new RollingBackupFileError(
        'DAMAGED',
        'This backup file is damaged: its contents do not match the checksum recorded when it was written. Restoring it would put wrong data in the program.',
      );
    }

    const iv = body.subarray(0, IV_BYTES);
    const authTag = body.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = body.subarray(IV_BYTES + TAG_BYTES);

    let compressed: Buffer;
    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
      decipher.setAuthTag(authTag);
      compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch {
      throw new RollingBackupFileError(
        'DECRYPT_FAILED',
        'This backup cannot be opened with the key on this machine. The key that wrote it is not the key that is here now.',
      );
    }

    let raw: Buffer;
    try {
      raw = await gunzip(compressed);
    } catch {
      throw new RollingBackupFileError(
        'DAMAGED',
        'This backup file is damaged: its contents could not be unpacked.',
      );
    }

    return { header, raw };
  }

  /**
   * Removes a temporary file left behind by a run that was killed mid-write. It
   * is never a backup, so it is deleted rather than offered as one.
   */
  public clearLeftovers(): void {
    for (const leftover of [this.writingPath, `${this.previousPath}${WRITING_SUFFIX}`]) {
      try {
        if (fs.existsSync(leftover)) fs.unlinkSync(leftover);
      } catch {
        /* a leftover we cannot remove will be overwritten by the next write anyway */
      }
    }
  }

  private writeAtomically(container: Buffer): void {
    fs.mkdirSync(this.directory, { recursive: true });

    // A fixed temporary name: a crash leaves exactly one of these, and the next
    // run replaces it instead of filling the folder with abandoned half-files.
    const handle = fs.openSync(this.writingPath, 'w');
    try {
      fs.writeFileSync(handle, container);
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }

    // The file being replaced becomes the previous generation, so a bad night
    // still leaves yesterday. Done before the rename, so the new file lands on a
    // path whose predecessor is already safe.
    this.keepPreviousGeneration();

    fs.renameSync(this.writingPath, this.filePath);
  }

  /**
   * Moves the current file to the previous slot.
   *
   * A hard link where the filesystem has them (same inode, no copy of the bytes),
   * a copy through a temporary name where it does not, so a FAT stick or a
   * different filesystem still gets its previous generation rather than an error.
   * The current file is never moved away: if this fails, it stays where it is and
   * the write still replaces it.
   */
  private keepPreviousGeneration(): void {
    if (!fs.existsSync(this.filePath)) return;

    try {
      if (fs.existsSync(this.previousPath)) fs.unlinkSync(this.previousPath);
      fs.linkSync(this.filePath, this.previousPath);
      return;
    } catch {
      // No hard links here: fall through to a copy.
    }

    const staging = `${this.previousPath}${WRITING_SUFFIX}`;
    try {
      fs.copyFileSync(this.filePath, staging);
      fs.renameSync(staging, this.previousPath);
    } catch {
      // A previous generation we cannot keep is not a reason to lose the new one.
      try {
        if (fs.existsSync(staging)) fs.unlinkSync(staging);
      } catch {
        /* nothing useful to do */
      }
    }
  }
}
