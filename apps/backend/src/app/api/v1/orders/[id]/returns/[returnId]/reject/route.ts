import { NextRequest, NextResponse } from 'next/server';
import { RejectReturnCommand } from '@packages/application-sales';
import { assertSalesPermission, getActorId, getCompanyId } from '../../../../../../../../lib/sales-permissions';
import { NotFoundError, ValidationError, handleApiError } from '../../../../../../../../lib/errors';
import { recordAuditEntry } from '../../../../../../../../lib/audit-log';
import { getSalesRepos } from '../../../../../sales/sales.deps';
import { serializeReturn } from '../../../../../sales/serialize';

/**
 * POST /api/v1/orders/:id/returns/:returnId/reject — refuses a pending refund.
 *
 * Approval was the only outcome a return could reach: a manager could restore
 * the stock and reverse the loyalty points but could not say no, so a disputed
 * return stayed pending forever and held its lines. Rejection closes it without
 * touching stock or loyalty — nothing was ever moved for a pending return, so
 * there is nothing to undo, and doing either here would credit stock that never
 * came back.
 *
 * Rejection is the same authority as approval (sales.refund.approve): whoever can
 * refund can decline to.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; returnId: string }> },
): Promise<NextResponse> {
  try {
    const { id, returnId } = await params;
    await assertSalesPermission(request, 'sales.refund.approve');

    const companyId = getCompanyId(request);
    const rejectedByUserId = getActorId(request);
    const repos = getSalesRepos();

    // The return is looked up before anything is written so the company and order
    // checks happen first. A return belongs to the company through its order.
    const existing = await repos.returnRepo.findById(returnId);
    if (!existing) throw new NotFoundError('return', returnId);

    const order = await repos.orderRepo.findById(id, companyId);
    if (!order || existing.originalOrderId !== order.id) {
      throw new NotFoundError('return', returnId);
    }

    if (existing.status !== 'pending_approval') {
      throw new ValidationError(
        `Return ${returnId} is ${existing.status}, only a return pending approval can be rejected`,
      );
    }

    const body: unknown = await request.json().catch(() => ({}));
    const reason = (body as { reason?: unknown } | null)?.reason;
    const rejectionReason = typeof reason === 'string' && reason.trim() ? reason.trim() : null;

    const returnEntity = await new RejectReturnCommand(repos.returnRepo).execute({
      companyId,
      orderId: id,
      returnId,
      rejectedByUserId,
    });

    await recordAuditEntry(request, {
      actionCode: 'return.rejected',
      entityType: 'sales_return',
      entityId: returnEntity.id,
      // The domain does not store a rejection reason, so the reason the manager
      // gave lives in the audit trail only. The entry says what changed; it does
      // not claim the return record holds a field it does not have.
      before: { status: 'pending_approval', orderId: id },
      after: { status: returnEntity.status, rejectedByUserId, reason: rejectionReason },
    });

    return NextResponse.json({ success: true, data: serializeReturn(returnEntity) });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
