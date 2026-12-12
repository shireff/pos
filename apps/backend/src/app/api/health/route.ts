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
 * `status` is 'degraded' whenever the database is unreachable or field-level
 * encryption is not up, so a degraded deployment is never reported as healthy.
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

  return NextResponse.json(
    {
      success: true,
      data: {
        status: dbConnected && encryptionActive ? 'ok' : 'degraded',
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
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
      },
    },
  );
}
