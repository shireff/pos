import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditEntry } from '../../../../../../lib/audit-log';
import { getMongoDb } from '../../../../../../lib/cloud-db';
import { getAuthContext } from '../../../../../../lib/auth';
import { assertCatalogPermission } from '../../../../../../lib/catalog-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { assertBackupCommandAllowed } from '../../../../../../lib/backup/backup-write-lock';
import { getRollingBackupService } from '../../../../../../lib/backup/rolling-backup';

/**
 * Puts the single backup file back over the shop's live data.
 *
 * The confirmation word is required by the application layer, not only by this
 * route, so a caller that forgets it is refused rather than obeyed. The restore
 * stays available while the account is locked (data-safety carve-out): a shop
 * that cannot sell must still be able to get its data back.
 */
const BodySchema = z.object({
  confirmText: z.string(),
  /** Which of the two files to put back. The current one unless asked otherwise. */
  generation: z.enum(['current', 'previous']).default('current'),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'backup.restore');

    const parsed = BodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const companyId = getAuthContext(request).companyId;
    const db = await getMongoDb();
    await assertBackupCommandAllowed(db, request, 'RestoreBackupCommand');

    const service = getRollingBackupService(db);
    const result = await service.restore(
      companyId,
      parsed.data.confirmText,
      parsed.data.generation,
    );

    await recordAuditEntry(request, {
      actionCode: 'backup.restored',
      entityType: 'backup',
      entityId: `rolling:${result.generation}:${result.createdAt}`,
      before: { source: 'rolling-file', generation: result.generation },
      after: {
        backupCreatedAt: result.createdAt,
        restoredCollections: result.restoredCollections,
        restoredRows: result.restoredRows,
        requiresRestart: true,
      },
    });

    return NextResponse.json(
      { success: true, data: { ...result, requiresRestart: true } },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
