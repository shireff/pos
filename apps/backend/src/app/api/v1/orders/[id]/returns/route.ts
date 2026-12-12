import { NextRequest, NextResponse } from 'next/server';
import { ProcessReturnCommand } from '@packages/application-sales';
import { assertSalesPermission, getActorId, getCompanyId } from '../../../../../../lib/sales-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { getSalesRepos, resolveWarehouseId } from '../../../sales/sales.deps';
import { ProcessReturnSchema } from '../../../sales/sales.schemas';
import { serializeReturn } from '../../../sales/serialize';
import { refundApprovalThresholdPiasters } from '../../../sales/sales.settings';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    await assertSalesPermission(request, 'sales.return.create');

    const body: unknown = await request.json();
    const parsed = ProcessReturnSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }
    const data = parsed.data;

    const companyId = getCompanyId(request);
    const returnedByUserId = data.returnedByUserId ?? getActorId(request);
    const repos = getSalesRepos();
    const warehouseId = data.warehouseId ?? (await resolveWarehouseId(repos, companyId, 'branch-1'));

    const command = new ProcessReturnCommand(
      repos.orderRepo,
      repos.returnRepo,
      repos.stockMovementRepo,
      repos.stockItemRepo,
      null,
      null,
      // The refund approval threshold is company configuration, read here on the
      // server. It used to arrive in the request body, which let the cashier
      // asking for the refund set the limit on their own refund.
      {
        getRefundApprovalThresholdPiasters: () =>
          Promise.resolve(refundApprovalThresholdPiasters()),
      },
    );
    const { returnEntity, autoApproved } = await command.execute({
      companyId,
      orderId: id,
      returnedByUserId,
      reason: data.reason,
      warehouseId,
      lines: data.lines.map((l) => ({
        orderLineId: l.orderLineId,
        batchId: l.batchId ?? null,
        returnQuantity: l.returnQuantity,
      })),
      refundMethod: data.refundMethod,
    });

    return NextResponse.json(
      { success: true, data: serializeReturn(returnEntity), autoApproved },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
