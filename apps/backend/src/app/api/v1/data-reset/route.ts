import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ForbiddenError, ValidationError, handleApiError } from '../../../../lib/errors';
import { getAuthContext } from '../../../../lib/auth';
import { requirePermission } from '../../../../lib/rbac';
import { recordAuditEntry } from '../../../../lib/audit-log';
import { getMongoDb } from '../../../../lib/cloud-db';
import {
  RESET_SCOPES,
  isResetScope,
  previewReset,
  runReset,
  type ResetScope,
} from '../../../../lib/data-reset';

/**
 * Zeroing this shop, from the shop's own app.
 *
 * Two calls: a preview, which counts what would go, and the reset itself. The
 * reset needs the shop's own name typed into `confirm`, because the owner asked
 * for a deliberate step and a shop that wipes its sales by accident cannot get
 * them back from here.
 *
 * Each scope has its own permission (data.reset.sales, .inventory, .customers,
 * .accounts), so a person may be allowed to clear one and not another.
 */
const BodySchema = z.object({
  scopes: z.array(z.string()).min(1, 'Choose at least one thing to erase'),
  reason: z.string().trim().min(1, 'Reason is mandatory'),
  confirm: z.string().trim().min(1, 'Type the shop name to confirm'),
});

async function permissionsFor(request: NextRequest): Promise<Set<string>> {
  const codes = new Set<string>();
  for (const scope of RESET_SCOPES) {
    const code = `data.reset.${scope}`;
    const guard = await requirePermission(code);
    try {
      await guard(request as never);
      codes.add(code);
    } catch {
      // Not this one: the scope is simply not offered to this person.
    }
  }
  if (codes.size === 0) throw new ForbiddenError('data.reset.sales');
  return codes;
}

function requestedScopes(raw: unknown): ResetScope[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  return list.filter(isResetScope);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const allowed = await permissionsFor(request);
    const { companyId } = getAuthContext(request);
    const url = new URL(request.url);
    const asked = requestedScopes(url.searchParams.get('scopes') ?? '');
    const scopes = (asked.length > 0 ? asked : RESET_SCOPES).filter((scope) =>
      allowed.has(`data.reset.${scope}`),
    );
    if (scopes.length === 0) throw new ForbiddenError('data.reset.sales');

    const db = await getMongoDb();
    const preview = await previewReset(db, companyId, scopes);
    return NextResponse.json(
      { success: true, data: { preview, allowedScopes: [...allowed] } },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const allowed = await permissionsFor(request);
    const { companyId } = getAuthContext(request);

    const parsed = BodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const scopes = requestedScopes(parsed.data.scopes);
    if (scopes.length === 0) throw new ValidationError('Choose at least one thing to erase');
    const refused = scopes.filter((scope) => !allowed.has(`data.reset.${scope}`));
    if (refused.length > 0) throw new ForbiddenError(`data.reset.${refused[0]}`);

    const db = await getMongoDb();
    const company = (await db
      .collection('companies')
      .findOne({ _id: companyId } as never)) as { name?: string } | null;
    if (!company) throw new ValidationError('This shop could not be read');
    if (parsed.data.confirm.trim() !== (company.name ?? '').trim()) {
      throw new ValidationError(
        'The confirmation does not match this shop. Type the shop name exactly to erase anything.',
      );
    }

    const result = await runReset(db, {
      companyId,
      scopes,
      reason: parsed.data.reason,
      actor: { id: getAuthContext(request).userId, source: 'shop' },
    });

    await recordAuditEntry(request, {
      actionCode: 'data.reset',
      entityType: 'company',
      entityId: companyId,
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
    return handleApiError(error, request);
  }
}
