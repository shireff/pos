/**
 * GET /api/health
 *
 * Returns the application health status including real database connectivity check.
 * Conforms to API.md §3 — standard API envelope.
 *
 * Response:
 *   200 { success: true, data: { status, timestamp, version, dbConnected,
 *         encryptionActive, encryptionMode, encryptionReason } }
 *
 * `status` is 'unhealthy' (HTTP 503) only when the database is unreachable: a
 * shop that cannot sell must page someone. A database that is up while
 * field-level encryption is not is 'degraded' (HTTP 200): the shop still sells,
 * and `encryptionReason` says why. A degraded deployment is never reported as
 * ok, and an unhealthy one never looks merely degraded.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getMongoDb } from '../../../lib/cloud-db';
import { getEncryptionStatus } from '@packages/infrastructure-mongodb/src/encryption';

const APP_VERSION = process.env.npm_package_version ?? '0.1.0';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestId = request.headers.get('x-request-id') ?? crypto.randomUUID();

  let dbConnected = false;

  try {
    const db = await getMongoDb();
    // Simple ping to verify connection is alive
    await db.command({ ping: 1 });
    dbConnected = true;
  } catch {
    dbConnected = false;
  }

  // The real encryption state, not a guess from an environment variable.
  const encryption = getEncryptionStatus();
  const encryptionActive = encryption.mode === 'csfle';

  // Three states, because two are not enough to monitor:
  //   unhealthy — no database, a shop cannot sell, page someone;
  //   degraded  — database up but encryption is not, the shop can still sell;
  //   ok        — database up and every collection encrypted.
  const status = !dbConnected ? 'unhealthy' : encryptionActive ? 'ok' : 'degraded';

  return NextResponse.json(
    {
      success: true,
      data: {
        status,
        healthy: dbConnected,
        timestamp: new Date().toISOString(),
        version: APP_VERSION,
        dbConnected,
        encryptionActive,
        encryptionMode: encryption.mode,
        encryptionReason: encryption.reason,
        requestId,
        appVersion: APP_VERSION,
      },
    },
    {
      status: dbConnected ? 200 : 503,
      headers: {
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
      },
    },
  );
}
