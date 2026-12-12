import * as fs from 'fs';
import { NextRequest, NextResponse } from 'next/server';
import { NotFoundError, DomainError, handleApiError } from '../../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../../lib/platform-admin-actor';
import { getMongoDb } from '../../../../../../../lib/cloud-db';
import {
  CompanyRollingBackupStore,
  rollingBackupFilePath,
} from '../../../../../../../lib/backup/rolling-backup';

/**
 * Hands the master a client's backup file as it sits on the server.
 *
 * The file is encrypted with that client's own backup key, which the server does
 * not have: a download is a file to keep somewhere safe or to hand back to the
 * shop, not something the master can read. Restoring is done through the
 * restore route, which runs in the client's own tenant.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    await requirePlatformAdminActor(request);
    const db = await getMongoDb();

    const company = await db.collection<{ _id: string; name?: string }>('companies').findOne({ _id: companyId });
    if (!company) throw new NotFoundError('client', companyId);

    const inspection = new CompanyRollingBackupStore().inspect(companyId);
    if (!inspection.exists) {
      throw new DomainError(
        'CLIENT_BACKUP_MISSING',
        'This client has no backup on the server yet. One is written by the daily run, or on demand from this panel.',
        404,
      );
    }

    const bytes = fs.readFileSync(rollingBackupFilePath(companyId));
    const safeName = `backup-${String(company.name ?? companyId).replace(/[^\w.-]+/g, '-')}.posbak`;

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'Content-Length': String(bytes.length),
      },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
