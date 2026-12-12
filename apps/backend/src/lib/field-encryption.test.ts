/**
 * Phase 20 — Security audit: field-level encryption is active.
 *
 * Rules under test:
 *   - docs/Security.md §3.1: "all collections encrypted at rest via MongoDB
 *     encrypted storage engine (field-level encryption via libmongocrypt + OS
 *     keystore) ... there is no unencrypted fallback for a local device
 *     database."
 *   - Phase 20 TODO, Security Audit Checklist: "MongoDB field-level encryption
 *     active — automated test."
 *
 * The suite cannot open a CSFLE-enabled mongod here, so it proves the two
 * properties that decide whether encryption can be *silently* skipped:
 *   1. the encryption helper refuses to encrypt before a key is loaded (so a
 *      caller cannot fall through to plaintext), and
 *   2. a connection whose encryption initialisation fails does not come up
 *      anyway (no unencrypted fallback).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ENCRYPTION_MODULE = '@packages/infrastructure-mongodb/src/encryption';
const CONNECTION_MODULE = '@packages/infrastructure-mongodb/src/mongo-connection';

describe('field-level encryption', () => {
  afterEach(() => {
    vi.doUnmock(ENCRYPTION_MODULE);
    vi.doUnmock('mongodb');
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('refuses to encrypt before the encryption client is initialised', async () => {
    vi.resetModules();
    const { encrypt } = await import(ENCRYPTION_MODULE);

    await expect(encrypt('+201000000000')).rejects.toThrow(/not initialized/i);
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

  it('does not bring the connection up when encryption initialisation fails', async () => {
    vi.resetModules();
    vi.doMock('mongodb', () => ({
      MongoClient: class {
        public async connect(): Promise<void> {}
        public db(): Record<string, never> {
          return {};
        }
        public async close(): Promise<void> {}
      },
      Binary: class {},
      ClientEncryption: class {},
    }));
    vi.doMock(ENCRYPTION_MODULE, () => ({
      initEncryption: vi.fn().mockRejectedValue(new Error('libmongocrypt unavailable')),
    }));

    const { MongoConnection } = await import(CONNECTION_MODULE);
    const connection = MongoConnection.getInstance('mongodb://127.0.0.1:27017', 'test');

    // docs/Security.md §3.1 — there is no unencrypted fallback.
    await expect(connection.connect()).rejects.toThrow();
  });
});
