import { NextRequest, NextResponse } from 'next/server';
import { costFor, readCosts } from '../../../../lib/sale-cost-snapshot';
import {
  CreateSaleCommand,
  SaleTotalsError,
  CreditSaleRefusedError,
  BuyerIdentityIncompleteError,
} from '@packages/application-sales';
import {
  MongoSaleReconciliationLog,
  MongoSaleLineOverrideRepository,
  MongoCustomerCreditPort,
  MongoInvoiceNumberAllocator,
  MongoCustomerRepository,
} from '@packages/infrastructure-mongodb';
import {
  assertSalesPermission,
  assertTenderPermissions,
  getActorId,
  getCompanyId,
} from '../../../../lib/sales-permissions';
import { handleApiError, ValidationError, DomainError, NotFoundError } from '../../../../lib/errors';
import { getSalesRepos, resolveWarehouseId } from '../sales/sales.deps';
import { CreateSaleSchema } from '../sales/sales.schemas';
import {
  creditSalePolicy,
  lineOverridesEnabled,
  refundApprovalThresholdPiasters,
} from '../sales/sales.settings';
import { serializeOrder } from '../sales/serialize';
import { getLicenseDeps } from '../../../../lib/license-deps';
import { recordInvoiceForOrder } from '../../../../lib/e-invoicing-sale';
import { resolveCompanyMarket, resolveShopVatRegistered } from '../../../../lib/company-market';
import { resolveCashierName } from '../../../../lib/cashier-name';
import type { BuyerIdentity, TaxMarket } from '@packages/domain-tax';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.view');

    const url = new URL(request.url);
    const companyId = getCompanyId(request);
    const filter = {
      branchId: url.searchParams.get('branchId') ?? undefined,
      cashierId: url.searchParams.get('cashierId') ?? undefined,
      status: url.searchParams.get('status') ?? undefined,
      dateFrom: url.searchParams.get('dateFrom') ?? undefined,
      dateTo: url.searchParams.get('dateTo') ?? undefined,
    };

    const { orderRepo } = getSalesRepos();
    const orders = await orderRepo.findByCompany(companyId, filter);

    return NextResponse.json({
      success: true,
      data: orders.map((o) => serializeOrder(o)),
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');

    const body: unknown = await request.json();
    const parsed = CreateSaleSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }
    const data = parsed.data;

    // Every tender in the body, before anything is read from the database: a
    // cashier without sales.tender.customer_credit must not be able to record a
    // credit sale by posting past the register screen.
    await assertTenderPermissions(
      request,
      data.payments.map((payment) => payment.tenderType),
    );

    const companyId = getCompanyId(request);

    // Only an active license permits selling. A pending, suspended, expired or
    // revoked one refuses the sale here rather than letting it through and
    // reconciling later.
    await getLicenseDeps().saleLicenseGuard.assertCanSell(companyId);

    const branchId = data.branchId;
    const cashierId = data.cashierId ?? getActorId(request);
    // The name the invoice prints beside "الكاشير": a document names a person,
    // and the sale keeps the name it was rung up under.
    const cashierName = await resolveCashierName(cashierId);
    const repos = getSalesRepos();
    const warehouseId = data.warehouseId ?? (await resolveWarehouseId(repos, companyId, branchId));

    // The buyer a standard tax invoice names, resolved from the customer record
    // once, here, so the command can copy it onto the sale. A customer id that
    // does not exist is refused rather than quietly turned into an anonymous
    // sale: the invoice would name nobody and the shop would not notice.
    let buyer: BuyerIdentity | null = null;
    let customerName: string | null = null;
    if (data.customerId) {
      const customer = await new MongoCustomerRepository().findById(data.customerId, companyId);
      if (!customer) throw new NotFoundError('customer', data.customerId);
      buyer = customer.taxIdentity;
      customerName = customer.name;
    }

    // Which market's rule applies: the country the shop trades in, recorded on
    // the tenant when it was provisioned. Never inferred from whether an
    // integration is switched on — a Saudi shop that has not configured ZATCA
    // yet is still judged by the Saudi rule.
    const market: TaxMarket = await resolveCompanyMarket(companyId);
    // Whether the shop is registered for VAT at all: an unregistered shop cannot
    // issue a standard tax invoice, and a sale that asks for one is refused.
    const shopVatRegistered = await resolveShopVatRegistered(companyId);

    const command = new CreateSaleCommand(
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
      undefined,
      // The number the customer reads comes from the shop's own series.
      new MongoInvoiceNumberAllocator(),
    );
    // The cost the line carries from here on: the batch it took, or its variant.
    // Read once, at the sale, because a return has to reverse what was posted.
    const costs = await readCosts(companyId, data.lines);

    const { order } = await command.execute({
      companyId,
      branchId,
      cashierId,
      cashierName,
      warehouseId,
      clientTxnId: data.clientTxnId,
      customerId: data.customerId ?? null,
      customerName,
      shiftSessionId: data.shiftSessionId ?? null,
      lines: data.lines.map((l) => ({
        productVariantId: l.productVariantId,
        productId: l.productId,
        batchId: l.batchId ?? null,
        isBundle: l.isBundle,
        quantity: l.quantity,
        unitPricePiasters: l.unitPricePiasters,
        discountAmountPiasters: l.discountAmountPiasters,
        taxAmountPiasters: l.taxAmountPiasters,
        costSnapshotPiasters: l.costSnapshotPiasters ?? costFor(l, costs),
        originalUnitPricePiasters: l.originalUnitPricePiasters,
        originalQuantity: l.originalQuantity,
        overrideReason: l.overrideReason ?? null,
      })),
      payments: data.payments.map((p) => ({
        tenderType: p.tenderType,
        amountPiasters: p.amountPiasters,
        providerReference: p.providerReference ?? null,
      })),
      discountRuleIds: data.discountRuleIds,
      couponCode: data.couponCode ?? null,
      creditApprovedByUserId: data.creditApprovedByUserId ?? null,
      invoiceKind: data.invoiceKind,
      buyer,
      market,
      shopVatRegistered,
    });

    // The ZATCA invoice is recorded before the response, because everything it
    // does is local: it signs with the branch's own key and writes to the
    // database, and the network is only touched later by the queue. Awaiting it
    // means the invoice exists before the till prints. It cannot fail the sale:
    // the sale already happened and the stock has moved.
    const zatca = await recordInvoiceForOrder({ companyId, order });

    return NextResponse.json(
      { success: true, data: serializeOrder(order), ...(zatca.recorded ? {} : { zatca }) },
      { status: 201 },
    );
  } catch (error) {
    // A sale whose totals do not add up is a coded refusal the register can
    // explain ("the discount is larger than the items"), not a raw 500.
    if (error instanceof SaleTotalsError) {
      return handleApiError(new DomainError(error.code, error.message, 422), request);
    }
    if (error instanceof CreditSaleRefusedError) {
      return handleApiError(new DomainError(error.code, error.message, 422), request);
    }
    // A standard tax invoice whose buyer is not identified: a coded refusal that
    // names the field the cashier has to fill in.
    if (error instanceof BuyerIdentityIncompleteError) {
      const refusal = new DomainError(error.code, error.message, 422);
      return handleApiError(refusal, request);
    }
    return handleApiError(error as unknown, request);
  }
}
