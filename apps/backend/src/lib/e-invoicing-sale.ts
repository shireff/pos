/**
 * The sale hook: recording a ZATCA invoice for a completed sale.
 *
 * Two properties matter more than anything else here:
 *
 *   1. **The sale never fails because of ZATCA.** The sale has already happened
 *      and the stock has moved by the time this runs. Every failure — no
 *      certificate, a branch that has not onboarded, a database error — is
 *      swallowed and logged, and the till carries on and prints.
 *   2. **Nothing here touches the network.** Signing uses the branch's own key and
 *      the invoice is written locally as `queued`; submission happens later, from
 *      the queue. That is what lets a shop sell with no connection and still have
 *      every invoice.
 */
import type { Order } from '@packages/domain-sales';
import type { ZatcaInvoiceLine } from '@packages/domain-e-invoicing';
import { getEInvoicingDeps } from './e-invoicing-deps';

/**
 * Builds the invoice lines from an order.
 *
 * The VAT rate is derived per line from the tax the sale actually charged, rather
 * than looked up again: the invoice must describe the money that changed hands,
 * and re-resolving a rule that has since been edited would produce a document
 * that disagrees with the receipt.
 */
export function invoiceLinesFromOrder(order: Order): ZatcaInvoiceLine[] {
  return order.lines.map((line, index) => {
    const net = line.unitPricePiasters * line.quantity - line.discountAmountPiasters;
    const tax = line.taxAmountPiasters;
    const rate = net > 0 ? Math.round((tax / net) * 10000) / 100 : 0;
    return {
      id: String(index + 1),
      // The name the line was written with at sale time, not today's catalogue.
      name: line.productName,
      quantity: line.quantity,
      unitPriceHalalas: line.unitPricePiasters,
      lineExtensionHalalas: net,
      vatRate: rate,
      vatHalalas: tax,
      taxCategory: rate === 0 ? ('Z' as const) : ('S' as const),
    };
  });
}

/** The invoice facts a sale produces. */
export interface SaleForInvoice {
  readonly companyId: string;
  readonly order: Order;
}

/**
 * Records the invoice, and never throws.
 *
 * Returns what happened so a caller that wants to log or show it can, and null
 * when the branch is not configured for ZATCA at all.
 */
export async function recordInvoiceForOrder(input: SaleForInvoice): Promise<{ recorded: boolean; reason?: string }> {
  try {
    const { order } = input;
    const outcome = await getEInvoicingDeps().recordInvoice.execute({
      companyId: input.companyId,
      branchId: order.branchId,
      orderId: order.id,
      invoiceNumber: order.id,
      issuedAt: order.createdAt,
      lines: invoiceLinesFromOrder(order),
      totals: {
        taxExclusiveHalalas: order.subtotalPiasters - order.discountTotalPiasters,
        taxHalalas: order.taxTotalPiasters,
        taxInclusiveHalalas: order.grandTotalPiasters,
        payableHalalas: order.grandTotalPiasters,
        allowanceHalalas: order.discountTotalPiasters > 0 ? order.discountTotalPiasters : undefined,
      },
      paymentMeansCode: '10',
    });
    return outcome.recorded ? { recorded: true } : { recorded: false, reason: outcome.reason };
  } catch (error) {
    // The sale already completed. Log it and let the till print.
    console.error('[zatca] recording the invoice for order failed', input.order.id, error);
    return { recorded: false, reason: (error as Error).message };
  }
}
