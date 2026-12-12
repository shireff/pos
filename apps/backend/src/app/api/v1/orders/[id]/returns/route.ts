import { NextRequest, NextResponse } from 'next/server';
import { ProcessReturnCommand } from '@packages/application-sales';
import { assertSalesPermission, getActorId, getCompanyId } from '../../../../../../lib/sales-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { getSalesRepos, resolveWarehouseId } from '../../../sales/sales.deps';
import { ProcessReturnSchema } from '../../../sales/sales.schemas';
import { serializeReturn } from '../../../sales/serialize';
import { refundApprovalThresholdPiasters } from '../../../sales/sales.settings';
import { getEInvoicingDeps } from '../../../../../../lib/e-invoicing-deps';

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

    // The fiscal side of the return: a credit note against the original invoice.
    // It never fails the return - the money has already gone back, and refusing
    // to record the return because ZATCA could not be told would be the wrong
    // trade. The outcome is reported so the invoice list can explain a gap.
    const order = await repos.orderRepo.findById(id, companyId);
    const creditNote = order
      ? await getEInvoicingDeps()
          .recordCreditNote.execute({
            companyId,
            branchId: order.branchId,
            orderId: id,
            returnId: returnEntity.id,
            reason: returnEntity.reason,
            issuedAt: new Date().toISOString(),
            lines: returnEntity.lines.map((line) => ({
              name: line.productName,
              sku: line.sku,
              quantity: line.quantity,
              unit: (line as { unit?: string }).unit,
              refundHalalas: line.refundAmountPiasters,
              vatRate: 15,
            })),
          })
          .catch(() => ({ recorded: false as const, reason: 'The credit note could not be recorded.' }))
      : { recorded: false as const, reason: 'The order could not be read, so no credit note was recorded.' };

    return NextResponse.json(
      { success: true, data: serializeReturn(returnEntity), autoApproved, creditNote },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
