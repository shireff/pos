/**
 * Phase 20 — Security audit: field-level encryption is never silently absent.
 *
 * Rules under test:
 *   - docs/Security.md §3.1: collections are encrypted at rest via the MongoDB
 *     encrypted storage engine; there is no unencrypted fallback for a local
 *     database.
 *   - The failure policy: production refuses to start without encryption;
 *     development and test come up in an explicit degraded mode that is
 *     logged, reported by the health endpoint, and refuses the operations that
 *     need an encrypted field, while the rest of the application keeps working.
 *
 * The suite cannot open a CSFLE-enabled mongod, so it drives the two things
 * that decide whether plaintext can be written without anyone knowing: the
 * mode the connection settles into, and what the encryption helper does in it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ENCRYPTION_MODULE = '@packages/infrastructure-mongodb/src/encryption';
const CONNECTION_MODULE = '@packages/infrastructure-mongodb/src/mongo-connection';

function mockMongoClient(): void {
  vi.doMock('mongodb', () => ({
    MongoClient: class {
      public async connect(): Promise<void> {}
      public db(): Record<string, unknown> {
        return { command: async () => ({ ok: 1 }) };
      }
      public async close(): Promise<void> {}
    },
    Binary: class {},
    ClientEncryption: class {},
  }));
}

/** Real encryption module, but its initialisation always fails. */
function mockFailingEncryption(reason = 'Cannot find module mongocrypt.node'): void {
  vi.doMock(ENCRYPTION_MODULE, async () => {
    const actual = await vi.importActual<Record<string, unknown>>(ENCRYPTION_MODULE);
    return { ...actual, initEncryption: vi.fn().mockRejectedValue(new Error(reason)) };
  });
}

describe('field-level encryption', () => {
  afterEach(() => {
    vi.doUnmock(ENCRYPTION_MODULE);
    vi.doUnmock('mongodb');
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('refuses to encrypt before the encryption client is initialised', async () => {
    vi.resetModules();
    const { encrypt, EncryptionUnavailableError } = await import(ENCRYPTION_MODULE);

    await expect(encrypt('+201000000000')).rejects.toBeInstanceOf(EncryptionUnavailableError);
  });

  it('takes the master key from DB_MASTER_KEY and does not write a key file', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sros-master-key-'));
    const keyHex = 'ab'.repeat(96);
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', '');
    vi.stubEnv('DB_MASTER_KEY', keyHex);
    vi.resetModules();

    const { getMasterKey } = await import(ENCRYPTION_MODULE);
    const key = await getMasterKey();

    expect(key.length).toBe(96);
    expect(key.toString('hex')).toBe(keyHex);
    expect(fs.existsSync(path.join(home, '.smart_retail_os_key'))).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('comes up in a reported degraded mode when encryption is unavailable outside production', async () => {
    vi.resetModules();
    mockMongoClient();
    mockFailingEncryption();

    const { MongoConnection } = await import(CONNECTION_MODULE);
    const connection = MongoConnection.getInstance('mongodb://127.0.0.1:27017', 'test');

    await expect(connection.connect()).resolves.toBeUndefined();

    // Visible, not silent: the mode and the reason are queryable.
    expect(connection.encryptionStatus().mode).toBe('degraded');
    expect(connection.encryptionStatus().reason).toMatch(/mongocrypt/);

    // The connection is usable, so a shop can still sell.
    expect(connection.db()).toBeDefined();

    // But nothing can be written through the encryption path.
    const { encrypt } = await import(ENCRYPTION_MODULE);
    await expect(encrypt('+201000000000')).rejects.toMatchObject({
      code: 'ENCRYPTION_UNAVAILABLE',
    });
  });

  it('refuses to start at all in production', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    mockMongoClient();
    mockFailingEncryption();

    const { MongoConnection } = await import(CONNECTION_MODULE);
    const connection = MongoConnection.getInstance('mongodb://127.0.0.1:27017', 'test');

    await expect(connection.connect()).rejects.toThrow(/refusing to start/);
  });
});
