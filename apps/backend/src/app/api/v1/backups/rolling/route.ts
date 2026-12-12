import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { nextDailyRunAt } from '@packages/application-backup';
import { recordAuditEntry } from '../../../../../lib/audit-log';
import { getMongoDb } from '../../../../../lib/cloud-db';
import { getAuthContext } from '../../../../../lib/auth';
import { assertCatalogPermission } from '../../../../../lib/catalog-permissions';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import {
  getRollingBackupService,
  MongoRollingBackupSettings,
  rollingBackupFilePath,
  rollingBackupFolder,
} from '../../../../../lib/backup/rolling-backup';
import { ensureRollingBackupScheduler } from '../../../../../lib/backup/rolling-backup-scheduler';

/**
 * The shop's rolling backup: one file, replaced.
 *
 * `GET` answers what is in the file and when it was written. Any signed-in user
 * of the tenant may read it: knowing that last night's backup happened is not a
 * privileged fact, and a cashier who is told "the backup is three days old"
 * is a cashier who can tell the owner.
 *
 * `POST` takes a backup now. That one is a user action, so it needs
 * `backup.trigger_manual`. The automatic triggers do not come through here with
 * a user's authority: the daily run is the scheduler's, and the app-close run is
 * a lifecycle event of the shop's own terminal.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getAuthContext(request).companyId;
    const db = await getMongoDb();

    ensureRollingBackupScheduler(db);
    const service = getRollingBackupService(db);
    const [status, settings] = await Promise.all([
      service.status(companyId),
      new MongoRollingBackupSettings(db).load(companyId),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        status,
        settings,
        nextDailyAt: nextDailyRunAt(new Date(), settings.dailyAt).toISOString(),
        folder: rollingBackupFolder(companyId),
        filePath: rollingBackupFilePath(companyId),
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

const RunBodySchema = z.object({
  trigger: z.enum(['manual', 'settings-change', 'app-close']).default('manual'),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => ({}))) as unknown;
    const parsed = RunBodySchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    // Only the button is a permissioned action. The lifecycle triggers are the
    // terminal taking care of its own shop, not a user asking for a privilege.
    if (parsed.data.trigger === 'manual') {
      await assertCatalogPermission(request, 'backup.trigger_manual');
    }

    const companyId = getAuthContext(request).companyId;
    const db = await getMongoDb();
    const service = getRollingBackupService(db);

    const outcome = await service.run(companyId, parsed.data.trigger);

    if (parsed.data.trigger === 'manual' && outcome.run) {
      await recordAuditEntry(request, {
        actionCode: 'backup.triggered',
        entityType: 'backup',
        entityId: outcome.run.id,
        after: {
          trigger: outcome.run.trigger,
          ok: outcome.run.ok,
          rowCount: outcome.run.rowCount ?? null,
          error: outcome.run.error ?? null,
        },
      });
    }

    return NextResponse.json({ success: true, data: outcome }, { status: 200 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
