import { NextRequest, NextResponse } from 'next/server';
import { getMongoDb } from '../../../../../../lib/cloud-db';
import { getAuthContext } from '../../../../../../lib/auth';
import { handleApiError } from '../../../../../../lib/errors';
import { startRollingBackupSession } from '../../../../../../lib/backup/rolling-backup-scheduler';

/**
 * Called once when the desktop app opens.
 *
 * Two things happen here, and both are the app saying "the shop is open":
 * the daily timer is started, and a backup that was missed while the app was
 * closed is taken now. Without this, a shop that is never open at 2am would
 * never be backed up on a schedule at all.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getAuthContext(request).companyId;
    const db = await getMongoDb();

    const result = await startRollingBackupSession(db, companyId);
    return NextResponse.json({ success: true, data: result }, { status: 200 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
