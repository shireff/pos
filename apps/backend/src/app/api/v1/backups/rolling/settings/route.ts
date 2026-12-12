import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { nextDailyRunAt } from '@packages/application-backup';
import { recordAuditEntry } from '../../../../../../lib/audit-log';
import { getMongoDb } from '../../../../../../lib/cloud-db';
import { getAuthContext } from '../../../../../../lib/auth';
import { assertCatalogPermission } from '../../../../../../lib/catalog-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import {
  getRollingBackupService,
  MongoRollingBackupSettings,
} from '../../../../../../lib/backup/rolling-backup';

/**
 * When the automatic backups happen, and which ones are on.
 *
 * Changing this is itself a settings change, so a backup is taken straight after
 * it is saved: the file the shop would restore is then one that matches the
 * configuration it is running under.
 */
const BodySchema = z.object({
  dailyAt: z.string().optional(),
  onSettingsChange: z.boolean().optional(),
  onAppClose: z.boolean().optional(),
});

export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'backup.configure_schedule');

    const parsed = BodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    if (parsed.data.dailyAt !== undefined && !/^([01]?\d|2[0-3]):([0-5]\d)$/.test(parsed.data.dailyAt)) {
      throw new ValidationError('The daily backup time must be written as HH:MM, for example 02:00.');
    }

    const companyId = getAuthContext(request).companyId;
    const db = await getMongoDb();
    const store = new MongoRollingBackupSettings(db);
    const before = await store.load(companyId);
    const after = await store.save(companyId, parsed.data);

    await recordAuditEntry(request, {
      actionCode: 'backup.schedule_changed',
      entityType: 'backup_settings',
      entityId: companyId,
      before,
      after,
    });

    if (after.onSettingsChange) {
      const service = getRollingBackupService(db);
      void service.run(companyId, 'settings-change').catch(() => undefined);
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          settings: after,
          nextDailyAt: nextDailyRunAt(new Date(), after.dailyAt).toISOString(),
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
