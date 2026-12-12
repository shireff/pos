import { Binary, ClientEncryption, MongoClient } from 'mongodb';

let clientEncryption: ClientEncryption | null = null;
let dataKeyId: Binary | null = null;

/** Whether field-level encryption is up, and why it is not when it is down. */
export type EncryptionMode = 'csfle' | 'degraded';

export interface EncryptionStatus {
  mode: EncryptionMode;
  reason: string | null;
}

let encryptionStatus: EncryptionStatus = {
  mode: 'degraded',
  reason: 'encryption has not been initialised yet',
};

export function getEncryptionStatus(): EncryptionStatus {
  return { ...encryptionStatus };
}

export function setEncryptionDegraded(reason: string): void {
  encryptionStatus = { mode: 'degraded', reason };
}

/**
 * Raised when an operation needs encrypted fields but encryption is not up.
 * The code is machine-readable so a route can answer 503 with a reason instead
 * of failing as an opaque 500.
 */
export class EncryptionUnavailableError extends Error {
  public readonly code = 'ENCRYPTION_UNAVAILABLE';

  public constructor(reason: string) {
    super(`Field-level encryption is unavailable: ${reason}`);
    this.name = 'EncryptionUnavailableError';
  }
}

// Webpack escape hatch: `__non_webpack_require__` is replaced by webpack with
// a real `require` that is NOT traced or bundled. This lets us load Node
// built-ins (`fs`, `path`) at runtime without webpack trying to resolve them
// at build time, which causes "Can't resolve 'fs'" in Next.js server builds.
declare const __non_webpack_require__: NodeRequire | undefined;
const nodeRequire: NodeRequire =
  typeof __non_webpack_require__ !== 'undefined' ? __non_webpack_require__ : require;

/**
 * Derives or retrieves the 96-byte Master Key.
 *
 * Priority:
 *  1. DB_MASTER_KEY env var (production / CI — preferred, set as 192-char hex)
 *  2. Key file on disk at ~/.smart_retail_os_key (local dev simulation)
 */
export async function getMasterKey(): Promise<Buffer> {
  const keyEnv = process.env.DB_MASTER_KEY;
  if (keyEnv) {
    const buf = Buffer.from(keyEnv, 'hex');
    if (buf.length === 96) return buf;
  }

  // The key the installer wrote into the shop's data folder. This is the copy
  // that travels with the data and with a backup, so it wins over anything in a
  // user profile: an app that generated a second key in ~ would encrypt with a
  // key that is not in the backup it tells the owner to take.
  const keyFs = nodeRequire('fs') as typeof import('fs');
  const keyPathModule = nodeRequire('path') as typeof import('path');
  const dataRoot =
    process.env.SMART_RETAIL_DATA_ROOT?.trim() ||
    (process.platform === 'win32'
      ? 'C:\\SmartRetailOS'
      : keyPathModule.join(process.env.HOME || '.', 'SmartRetailOS'));
  const installedKeyPath =
    process.env.SMART_RETAIL_MASTER_KEY_FILE?.trim() ||
    keyPathModule.join(dataRoot, 'config', 'master.key');
  try {
    if (keyFs.existsSync(installedKeyPath)) {
      const text = keyFs.readFileSync(installedKeyPath, 'utf-8').trim();
      const fromFile = /^[0-9a-f]{192}$/i.test(text) ? Buffer.from(text, 'hex') : null;
      if (fromFile && fromFile.length === 96) return fromFile;
    }
  } catch {
    // unreadable key file: fall through to the development locations below
  }

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const fs = nodeRequire('fs') as typeof import('fs');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const nodePath = nodeRequire('path') as typeof import('path');

  const keyPath = nodePath.resolve(
    process.env.USERPROFILE || process.env.HOME || '.',
    '.smart_retail_os_key',
  );

  if (fs.existsSync(keyPath)) {
    const key = fs.readFileSync(keyPath);
    if (key.length === 96) return key;
  }

  const randomBytes = new Uint8Array(96);
  globalThis.crypto.getRandomValues(randomBytes);
  const generated = Buffer.from(randomBytes);
  fs.writeFileSync(keyPath, generated, { mode: 0o600 });
  return generated;
}

/**
 * Initializes CSFLE Client encryption.
 */
export async function initEncryption(client: MongoClient): Promise<void> {
  const masterKey = await getMasterKey();
  const kmsProviders = { local: { key: masterKey } };

  const keyVaultDb = client.db('encryption');
  const keyVaultColl = keyVaultDb.collection<{ _id: Binary; keyAltNames?: string[] }>('__keyVault');

  await keyVaultColl.createIndex({ keyAltNames: 1 }, { unique: true, sparse: true });

  clientEncryption = new ClientEncryption(client, {
    keyVaultNamespace: 'encryption.__keyVault',
    kmsProviders,
  });

  const existingKey = await keyVaultColl.findOne({ keyAltNames: 'primary-data-key' });
  if (!existingKey) {
    dataKeyId = await clientEncryption.createDataKey('local', {
      keyAltNames: ['primary-data-key'],
    });
  } else {
    dataKeyId = existingKey._id;
  }

  encryptionStatus = { mode: 'csfle', reason: null };
}

/**
 * Encrypts a string value using deterministic AES-256.
 */
export async function encrypt(value: string): Promise<Binary> {
  if (!clientEncryption || !dataKeyId) {
    throw new EncryptionUnavailableError(
      encryptionStatus.reason ?? 'encryption has not been initialised',
    );
  }
  return clientEncryption.encrypt(value, {
    keyId: dataKeyId,
    algorithm: 'AEAD_AES_256_CBC_HMAC_SHA_512-Deterministic',
  });
}

/**
 * Decrypts a binary field.
 */
export async function decrypt(value: Binary): Promise<string> {
  if (!clientEncryption) {
    throw new EncryptionUnavailableError(
      encryptionStatus.reason ?? 'encryption has not been initialised',
    );
  }
  return clientEncryption.decrypt(value) as Promise<string>;
}
