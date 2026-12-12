import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { CLIENT_DATA_RESET_ACTION } from '@packages/domain-platform-admin';
import { NotFoundError, ValidationError, handleApiError } from '../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../lib/platform-admin-actor';
import { platformAdminActionRecorder } from '../../../../../../lib/platform-admin-audit';
import { getMongoDb } from '../../../../../../lib/cloud-db';
import {
  RESET_SCOPES,
  isResetScope,
  previewReset,
  runReset,
  type ResetScope,
} from '../../../../../../lib/data-reset';

/**
 * Zeroing a client, from the master panel.
 *
 * The same operation the shop can run on itself, with the same guarantees: a
 * backup first that must land, a closure record naming it, and the scopes the
 * operator picked. The differences are the locks, because this is someone
 * else's shop: a written reason and the client's own id typed into the
 * confirmation field.
 *
 * The restore points are listed here too: every closure is one, and the backup
 * it names is what the existing restore endpoint puts back.
 */
const BodySchema = z.object({
  scopes: z.array(z.string()).min(1, 'Choose at least one thing to erase'),
  reason: z.string().trim().min(1, 'Reason is mandatory'),
  confirmCompanyId: z.string().trim().min(1),
});

function scopesFrom(raw: unknown): ResetScope[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  return list.filter(isResetScope);
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    await requirePlatformAdminActor(request);
    const db = await getMongoDb();
    const company = (await db
      .collection('companies')
      .findOne({ _id: companyId } as never)) as { name?: string } | null;
    if (!company) throw new NotFoundError('client', companyId);

    const url = new URL(request.url);
    const asked = scopesFrom(url.searchParams.get('scopes') ?? '');
    const preview = await previewReset(db, companyId, asked.length > 0 ? asked : RESET_SCOPES);

    const closures = await db
      .collection('period_closures')
      .find({ company_id: companyId } as never)
      .sort({ closed_at: -1 })
      .limit(20)
      .toArray();

    return NextResponse.json(
      {
        success: true,
        data: {
          companyName: company.name ?? null,
          scopes: RESET_SCOPES,
          preview,
          restorePoints: closures.map((closure) => ({
            closureId: String(closure._id),
            closedAt:
              closure.closed_at instanceof Date ? closure.closed_at.toISOString() : String(closure.closed_at),
            scopes: closure.scopes ?? [],
            rowsErased: closure.rows_erased ?? 0,
            backupRunId: closure.backup_run_id ?? null,
            backupAt: closure.backup_at ?? null,
            actorId: closure.actor_id ?? null,
            actorSource: closure.actor_source ?? null,
            reason: closure.reason ?? null,
            chartReseeded: closure.chart_reseeded ?? false,
          })),
        },
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof NotFoundError) return handleApiError(error, request);
    return handleApiError(error, request);
  }
}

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
    if (parsed.data.confirmCompanyId.trim() !== companyId) {
      throw new ValidationError(
        'The confirmation does not match this client. Type the client id exactly to reset it.',
      );
    }
    const scopes = scopesFrom(parsed.data.scopes);
    if (scopes.length === 0) throw new ValidationError('Choose at least one thing to erase');

    const db = await getMongoDb();
    const company = (await db
      .collection('companies')
      .findOne({ _id: companyId } as never)) as { name?: string } | null;
    if (!company) throw new NotFoundError('client', companyId);

    const result = await runReset(db, {
      companyId,
      scopes,
      reason: parsed.data.reason,
      actor: { id: adminId, source: 'platform' },
    });

    await platformAdminActionRecorder.record({
      platformAdminId: adminId,
      targetCompanyId: companyId,
      actionCode: CLIENT_DATA_RESET_ACTION,
      reason: parsed.data.reason,
      before: { scopes, backupAt: result.backupAt },
      after: {
        rowsErased: result.rows,
        erased: result.erased,
        backupRunId: result.backupRunId,
        closureId: result.closureId,
        chartReseeded: result.chartReseeded,
      },
    });

    return NextResponse.json({ success: true, data: { reset: result } }, { status: 200 });
  } catch (error) {
    if (error instanceof NotFoundError) return handleApiError(error, request);
    return handleApiError(error, request);
  }
}
