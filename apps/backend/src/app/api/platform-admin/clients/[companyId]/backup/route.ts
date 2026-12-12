import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  DomainError,
  NotFoundError,
  ValidationError,
  handleApiError,
} from '../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../lib/platform-admin-actor';
import { platformAdminActionRecorder } from '../../../../../../lib/platform-admin-audit';
import { CLIENT_BACKUP_TRIGGERED_ACTION } from '@packages/domain-platform-admin';
import { getMongoDb } from '../../../../../../lib/cloud-db';
import {
  CompanyRollingBackupStore,
  getRollingBackupService,
  MongoRollingBackupRunLog,
  MongoRollingBackupSettings,
  rollingBackupFilePath,
} from '../../../../../../lib/backup/rolling-backup';

/**
 * A client's backup, seen from the master panel.
 *
 * What this shows is the copy the server holds: the client's data as it has
 * reached the cloud, in the same one-file-per-client format the shop's own
 * machine uses. It is not a copy of the shop's disk — rows that never synced are
 * not here, and the panel says so rather than implying a completeness it does
 * not have.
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

    const [runs, settings] = await Promise.all([
      new MongoRollingBackupRunLog(db).recent(companyId, 10),
      new MongoRollingBackupSettings(db).load(companyId),
    ]);

    const store = new CompanyRollingBackupStore();
    const file = store.inspect(companyId);
    const previous = store.inspect(companyId, 'previous');

    return NextResponse.json(
      {
        success: true,
        data: {
          backup: {
            file,
            previous,
            filePath: rollingBackupFilePath(companyId),
            lastRun: runs[0] ?? null,
            lastSuccessfulRun: runs.find((run) => run.ok) ?? null,
            recentRuns: runs,
            settings,
            scope: 'server-synced-data',
          },
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

const TriggerSchema = z.object({
  reason: z.string().trim().min(1, 'Reason is mandatory'),
});

/** Takes a backup of this client's data now, on the server. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    const { adminId } = await requirePlatformAdminActor(request);

    const parsed = TriggerSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const db = await getMongoDb();
    const company = await db.collection<{ _id: string; name?: string }>('companies').findOne({ _id: companyId });
    if (!company) throw new NotFoundError('client', companyId);

    const outcome = await getRollingBackupService(db).run(companyId, 'manual');
    if (!outcome.run) {
      throw new DomainError(
        'BACKUP_ALREADY_RUNNING',
        'A backup of this client is already being written; try again in a moment',
        409,
      );
    }

    await platformAdminActionRecorder.record({
      platformAdminId: adminId,
      targetCompanyId: companyId,
      actionCode: CLIENT_BACKUP_TRIGGERED_ACTION,
      reason: parsed.data.reason,
      after: {
        ok: outcome.run.ok,
        rowCount: outcome.run.rowCount ?? null,
        sizeBytes: outcome.run.sizeBytes ?? null,
        error: outcome.run.error ?? null,
      },
    });

    return NextResponse.json({ success: true, data: { run: outcome.run } }, { status: 200 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
