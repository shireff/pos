import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { NotFoundError, ValidationError, handleApiError } from '../../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../../lib/platform-admin-actor';
import { platformAdminActionRecorder } from '../../../../../../../lib/platform-admin-audit';
import { CLIENT_BACKUP_RESTORED_ACTION } from '@packages/domain-platform-admin';
import { getMongoDb } from '../../../../../../../lib/cloud-db';
import { getRollingBackupService } from '../../../../../../../lib/backup/rolling-backup';

/**
 * Puts a client's server-side backup back over that client's data.
 *
 * Two locks, because this is the most destructive thing the master panel can do
 * to someone else's shop: a written reason, and the client's own id typed into
 * the confirmation field. A person who can do both knows which shop they are
 * pointing at.
 */
const BodySchema = z.object({
  reason: z.string().trim().min(1, 'Reason is mandatory'),
  confirmCompanyId: z.string().trim().min(1),
  generation: z.enum(['current', 'previous']).default('current'),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    const { adminId } = await requirePlatformAdminActor(request);

    const parsed = BodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    if (parsed.data.confirmCompanyId !== companyId) {
      throw new ValidationError(
        'The confirmation does not match this client. Type the client id exactly to restore its data.',
      );
    }

    const db = await getMongoDb();
    const company = await db.collection<{ _id: string; name?: string }>('companies').findOne({ _id: companyId });
    if (!company) throw new NotFoundError('client', companyId);

    const result = await getRollingBackupService(db).restore(
      companyId,
      'RESTORE',
      parsed.data.generation,
    );

    await platformAdminActionRecorder.record({
      platformAdminId: adminId,
      targetCompanyId: companyId,
      actionCode: CLIENT_BACKUP_RESTORED_ACTION,
      reason: parsed.data.reason,
      before: { source: 'server rolling backup' },
      after: {
        backupCreatedAt: result.createdAt,
        generation: result.generation,
        restoredCollections: result.restoredCollections,
        restoredRows: result.restoredRows,
      },
    });

    return NextResponse.json({ success: true, data: result }, { status: 200 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
