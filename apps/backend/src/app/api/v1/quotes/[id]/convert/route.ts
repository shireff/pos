import { NextRequest, NextResponse } from 'next/server';
import { ConvertQuoteCommand, CreateSaleCommand } from '@packages/application-sales';
import {
  MongoCustomerCreditPort,
  MongoQuoteRepository,
  MongoSaleLineOverrideRepository,
  MongoSaleReconciliationLog,
} from '@packages/infrastructure-mongodb';
import { Identifier } from '@packages/shared-kernel';
import { assertSalesPermission, getActorId, getCompanyId } from '../../../../../../lib/sales-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { getSalesRepos, resolveWarehouseId } from '../../../sales/sales.deps';
import { ConvertQuoteSchema } from '../../quotes.schemas';
import { serializeQuote } from '../../serialize';
import {
  creditSalePolicy,
  lineOverridesEnabled,
  refundApprovalThresholdPiasters,
} from '../../../sales/sales.settings';

/**
 * Turns a quote into a sale, taking payment at the same time.
 *
 * The sale is created through the same CreateSaleCommand as a counter sale, so
 * stock, tax, totals reconciliation and credit rules all apply exactly as they
 * do at the till. The quote is then marked converted with the order id, which is
 * how the trail from the price offered to the money taken survives.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    await assertSalesPermission(request, 'sales.create');

    const body: unknown = await request.json();
    const parsed = ConvertQuoteSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((e) => e.message).join('; '));
    }
    const data = parsed.data;
    const companyId = getCompanyId(request);
    const repos = getSalesRepos();

    const command = new ConvertQuoteCommand(new MongoQuoteRepository());
    const quote = await command.execute({
      companyId,
      quoteId: id,
      createSale: async (q) => {
        const warehouseId = data.warehouseId ?? (await resolveWarehouseId(repos, companyId, q.branchId));
        const sale = new CreateSaleCommand(
          repos.orderRepo,
          repos.stockMovementRepo,
          repos.stockItemRepo,
          repos.batchRepo,
          null,
          null,
          repos.discountRepo,
          repos.couponRepo,
          repos.taxRuleRepo,
          new MongoSaleReconciliationLog(),
          repos.variantSnapshots,
          new MongoSaleLineOverrideRepository(),
          {
            getRefundApprovalThresholdPiasters: () => Promise.resolve(refundApprovalThresholdPiasters()),
            areLineOverridesEnabled: () => Promise.resolve(lineOverridesEnabled()),
          },
          new MongoCustomerCreditPort(() => creditSalePolicy()),
        );
        const { order } = await sale.execute({
          companyId,
          branchId: q.branchId,
          cashierId: getActorId(request),
          warehouseId,
          clientTxnId: `quote-${q.id}-${Identifier.generate()}`,
          customerId: q.customerId,
          shiftSessionId: data.shiftSessionId ?? null,
          lines: q.lines.map((l) => ({
            productVariantId: l.productVariantId,
            productId: l.productId,
            quantity: l.quantity,
            unitPricePiasters: l.unitPricePiasters,
            discountAmountPiasters: l.discountAmountPiasters,
            taxAmountPiasters: 0,
          })),
          payments: data.payments.map((p) => ({
            tenderType: p.tenderType,
            amountPiasters: p.amountPiasters,
            providerReference: p.providerReference ?? null,
          })),
        });
        return order.id;
      },
    });

    return NextResponse.json({ success: true, data: serializeQuote(quote) });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
