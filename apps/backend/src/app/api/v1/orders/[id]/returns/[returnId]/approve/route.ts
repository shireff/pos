import { recordAuditEntry } from '../../../../../../../../lib/audit-log';
import { NextRequest, NextResponse } from 'next/server';
import { ApproveReturnCommand } from '@packages/application-sales';
import { assertSalesPermission, getActorId, getCompanyId } from '../../../../../../../../lib/sales-permissions';
import { handleApiError } from '../../../../../../../../lib/errors';
import { getSalesRepos, resolveWarehouseId } from '../../../../../sales/sales.deps';
import { serializeReturn } from '../../../../../sales/serialize';
import { ChartOfAccounts, SaleReturnPosting } from '@packages/domain-accounting';
import { ValidationError } from '../../../../../../../../lib/errors';
import { postReturn } from '../../../../../../../../lib/shift-accounting';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; returnId: string }> },
): Promise<NextResponse> {
  try {
    const { id, returnId } = await params;
    await assertSalesPermission(request, 'sales.refund.approve');

    const body: unknown = await request.json().catch(() => ({}));
    const parsed = (body ?? {}) as { approvedByUserId?: string };
    const approvedByUserId = parsed.approvedByUserId ?? getActorId(request);

    const companyId = getCompanyId(request);
    const repos = getSalesRepos();
    const warehouseId = await resolveWarehouseId(repos, companyId, 'branch-1');

    // What the goods coming back cost the shop, as the sale recorded it. The return
    // reverses that sale, so this is the figure to use: not today's batch cost,
    // which may have moved since.
    const pending = await repos.returnRepo.findById(returnId);
    if (!pending) throw new ValidationError('No such return');
    const order = await repos.orderRepo.findById(id, companyId);
    if (!order) throw new ValidationError('No such sale');

    let costPiasters = 0;
    for (const line of pending.lines) {
      const original = order.lines.find((candidate) => candidate.id === line.originalOrderLineId);
      if (!original || original.costSnapshotPiasters <= 0) {
        // Refuse rather than guess: a zero cost understates stock and overstates
        // cost of goods, and it would look like a successful posting.
        throw new ValidationError(
          `The returned line ${line.productName} has no cost recorded at the sale, so the return cannot be posted.`,
        );
      }
      costPiasters += original.costSnapshotPiasters * line.quantity;
    }

    const command = new ApproveReturnCommand(
      repos.orderRepo,
      repos.returnRepo,
      repos.stockMovementRepo,
      repos.stockItemRepo,
      null,
    );
    const returnEntity = await command.execute({
      companyId,
      orderId: id,
      returnId: returnId,
      approvedByUserId,
      warehouseId,
    });

    await recordAuditEntry(request, {
      actionCode: 'return.approved',
      entityType: 'sales_return',
      entityId: returnEntity.id,
      before: { status: 'pending_approval', orderId: id },
      after: { status: returnEntity.status, approvedByUserId },
    });

    // The return in the books: goods back into stock, the cost back off cost of
    // goods, the tax back off what is owed, and the customer paid through the rail
    // the sale came in on. Keyed on the return document, so a retry posts nothing.
    const accounting = await postReturn({
      companyId,
      branchId: order.branchId,
      returnEntity,
      order,
      costPiasters,
      approvedByUserId,
    });

    return NextResponse.json({
      success: true,
      data: { ...serializeReturn(returnEntity), accounting },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
