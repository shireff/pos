/**
 * Phase 20 — the health endpoint must be usable by a monitoring tool.
 *
 * Before this test the endpoint derived `encryptionActive` from
 * MONGODB_CLIENT_ENCRYPTION_KEY, an environment variable nothing sets and which
 * has nothing to do with CSFLE, so a deployment running without field-level
 * encryption reported itself healthy (docs/Security.md §3.1).
 *
 * It also needs three states, not two: a shop that can still sell must not look
 * down, and a shop that cannot sell must not look merely degraded. So
 * 'unhealthy' is the only status that answers 5xx.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const ENCRYPTION_MODULE = '@packages/infrastructure-mongodb/src/encryption';
const CLOUD_DB_MODULE = '../../../lib/cloud-db';

function mockEncryption(mode: 'csfle' | 'degraded', reason: string | null): void {
  vi.doMock(ENCRYPTION_MODULE, async () => {
    const actual = await vi.importActual<Record<string, unknown>>(ENCRYPTION_MODULE);
    return { ...actual, getEncryptionStatus: () => ({ mode, reason }) };
  });
}

function mockDatabase(up: boolean): void {
  vi.doMock(CLOUD_DB_MODULE, () => ({
    getMongoDb: async () => {
      if (!up) throw new Error('MongoServerSelectionError');
      return { command: async () => ({ ok: 1 }) };
    },
  }));
}

async function callHealth(): Promise<{ status: number; data: Record<string, unknown> }> {
  const { GET } = await import('./route');
  const response = await GET(new NextRequest('http://localhost/api/health'));
  const body = await response.json();
  return { status: response.status, data: body.data };
}

describe('GET /api/health — status for monitoring', () => {
  afterEach(() => {
    vi.doUnmock(ENCRYPTION_MODULE);
    vi.doUnmock(CLOUD_DB_MODULE);
    vi.resetModules();
  });

  it('reports ok with 200 when the database and encryption are both up', async () => {
    vi.resetModules();
    mockDatabase(true);
    mockEncryption('csfle', null);

    const { status, data } = await callHealth();

    expect(status).toBe(200);
    expect(data).toMatchObject({
      status: 'ok',
      healthy: true,
      dbConnected: true,
      encryptionActive: true,
      encryptionMode: 'csfle',
    });
  });

  it('reports degraded with 200 when only encryption is down, so a selling shop does not page', async () => {
    vi.resetModules();
    mockDatabase(true);
    mockEncryption('degraded', 'Cannot find module mongocrypt.node');

    const { status, data } = await callHealth();

    expect(status).toBe(200);
    expect(data).toMatchObject({
      status: 'degraded',
      healthy: true,
      dbConnected: true,
      encryptionActive: false,
      encryptionMode: 'degraded',
      encryptionReason: 'Cannot find module mongocrypt.node',
    });
  });

  it('reports unhealthy with 503 when the database is unreachable', async () => {
    vi.resetModules();
    mockDatabase(false);
    mockEncryption('degraded', 'encryption has not been initialised yet');

    const { status, data } = await callHealth();

    expect(status).toBe(503);
    expect(data).toMatchObject({ status: 'unhealthy', healthy: false, dbConnected: false });
  });
});
