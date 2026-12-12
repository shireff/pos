/**
 * Phase 20 — the health endpoint must report the real encryption mode.
 *
 * Before this test the endpoint derived `encryptionActive` from
 * MONGODB_CLIENT_ENCRYPTION_KEY, an environment variable nothing sets and which
 * has nothing to do with CSFLE, so a deployment running without field-level
 * encryption reported itself healthy. A degraded mode nobody can see is the same
 * as a silent unencrypted connection (docs/Security.md §3.1).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const ENCRYPTION_MODULE = '@packages/infrastructure-mongodb/src/encryption';

function mockStatus(mode: 'csfle' | 'degraded', reason: string | null): void {
  vi.doMock(ENCRYPTION_MODULE, async () => {
    const actual = await vi.importActual<Record<string, unknown>>(ENCRYPTION_MODULE);
    return { ...actual, getEncryptionStatus: () => ({ mode, reason }) };
  });
}

vi.mock('../../../lib/cloud-db', () => ({
  getMongoDb: async () => ({ command: async () => ({ ok: 1 }) }),
}));

describe('GET /api/health — encryption mode', () => {
  afterEach(() => {
    vi.doUnmock(ENCRYPTION_MODULE);
    vi.resetModules();
  });

  it('reports ok when encryption is up', async () => {
    vi.resetModules();
    mockStatus('csfle', null);
    const { GET } = await import('./route');

    const response = await GET(new NextRequest('http://localhost/api/health'));
    const body = await response.json();

    expect(body.data).toMatchObject({
      status: 'ok',
      dbConnected: true,
      encryptionActive: true,
      encryptionMode: 'csfle',
    });
  });

  it('reports degraded with the reason when encryption is not up', async () => {
    vi.resetModules();
    mockStatus('degraded', 'Cannot find module mongocrypt.node');
    const { GET } = await import('./route');

    const response = await GET(new NextRequest('http://localhost/api/health'));
    const body = await response.json();

    expect(body.data).toMatchObject({
      status: 'degraded',
      dbConnected: true,
      encryptionActive: false,
      encryptionMode: 'degraded',
      encryptionReason: 'Cannot find module mongocrypt.node',
    });
  });
});
