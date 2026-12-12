import { NextRequest, NextResponse } from 'next/server';
import {
  SaleTotalsError,
  CreditSaleRefusedError,
  BuyerIdentityIncompleteError,
} from '@packages/application-sales';
import { MongoCustomerRepository } from '@packages/infrastructure-mongodb';
import {
  assertSalesPermission,
  assertTenderPermissions,
  getActorId,
  getCompanyId,
} from '../../../../../../../lib/sales-permissions';
import {
  DomainError,
  NotFoundError,
  ValidationError,
  describeIssues,
  handleApiError,
} from '../../../../../../../lib/errors';
import { getLicenseDeps } from '../../../../../../../lib/license-deps';
import { recordInvoiceForOrder } from '../../../../../../../lib/e-invoicing-sale';
import { resolveCompanyMarket } from '../../../../../../../lib/company-market';
import { getRestaurantDeps, resolveWarehouseId } from '../../../restaurant.deps';
import { CloseTicketSchema } from '../../../restaurant.schemas';
import { handleRestaurantError } from '../../../restaurant.errors';
import { serializeTicket } from '../../../serialize';
import { serializeOrder } from '../../../../sales/serialize';
import type { BuyerIdentity, TaxMarket } from '@packages/domain-tax';

/**
 * Closes the table's bill into the one sale it is worth.
 *
 * Everything that makes a sale a sale happens here and nowhere earlier: the
 * invoice number, the tax, the tenders, the ledger entry and the e-invoice
 * record. The route does the same checks the register's POST /api/v1/orders
 * does — permission per tender, an active licence, the buyer a standard invoice
 * needs — because a restaurant is not exempt from any of them.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const { id } = await context.params;
    const body: unknown = await request.json();
    const parsed = CloseTicketSchema.safeParse(body);
    if (!parsed.success) throw new ValidationError(describeIssues(parsed.error.issues));
    const data = parsed.data;

    // Every tender in the body, before anything is read: a waiter without the
    // right for a tender must not record it by posting past the floor screen.
    await assertTenderPermissions(
      request,
      data.payments.map((payment) => payment.tenderType),
    );

    const companyId = getCompanyId(request);
    const actorId = getActorId(request);

    // Only an active licence permits selling.
    await getLicenseDeps().saleLicenseGuard.assertCanSell(companyId);

    const deps = getRestaurantDeps();
    const ticket = await deps.ticket.execute({ companyId, ticketId: id });
    const warehouseId = await resolveWarehouseId(deps.sales, companyId, ticket.invoice.branchId);

    let buyer: BuyerIdentity | null = null;
    let customerName: string | null = null;
    if (data.customerId) {
      const customer = await new MongoCustomerRepository().findById(data.customerId, companyId);
      if (!customer) throw new NotFoundError('customer', data.customerId);
      buyer = customer.taxIdentity;
      customerName = customer.name;
    }

    const market: TaxMarket = await resolveCompanyMarket(companyId);

    const { ticket: closed, order } = await deps.closeTicket.execute({
      companyId,
      ticketId: id,
      closedByUserId: actorId,
      warehouseId,
      clientTxnId: data.clientTxnId ?? `restaurant-close-${id}`,
      payments: data.payments.map((payment) => ({
        tenderType: payment.tenderType,
        amountPiasters: payment.amountPiasters,
      })),
      customerId: data.customerId ?? null,
      customerName,
      invoiceKind: data.invoiceKind,
      buyer,
      market,
    });

    // The invoice is recorded before the response, as on every other sale: the
    // sale already happened and the money has already been taken.
    const zatca = await recordInvoiceForOrder({ companyId, order });

    return NextResponse.json(
      {
        success: true,
        data: {
          ticket: serializeTicket(closed),
          order: serializeOrder(order),
          ...(zatca.recorded ? {} : { zatca }),
        },
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof SaleTotalsError) {
      return handleApiError(new DomainError(error.code, error.message, 422), request);
    }
    if (error instanceof CreditSaleRefusedError) {
      return handleApiError(new DomainError(error.code, error.message, 422), request);
    }
    if (error instanceof BuyerIdentityIncompleteError) {
      return handleApiError(new DomainError(error.code, error.message, 422), request);
    }
    return handleRestaurantError(error, request);
  }
}
