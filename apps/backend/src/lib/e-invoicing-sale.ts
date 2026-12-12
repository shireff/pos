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
import type { BuyerIdentity } from '@packages/domain-tax';
import type { BuyerIdScheme, ZatcaBuyerParty, ZatcaInvoiceLine } from '@packages/domain-e-invoicing';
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
      // The line's own unit, when the sale recorded one: a weighed line must not
      // go out as pieces (see domain-e-invoicing/units.ts).
      unit: (line as { unit?: string }).unit,
      unitPriceHalalas: line.unitPricePiasters,
      lineExtensionHalalas: net,
      vatRate: rate,
      vatHalalas: tax,
      taxCategory: rate === 0 ? ('Z' as const) : ('S' as const),
    };
  });
}

/**
 * Which of the buyer's identifiers goes on the invoice, and under which scheme.
 *
 * BR-KSA-14: a buyer who holds a VAT number is identified by it and needs no
 * other ID; one who does not is identified by another registered document, and
 * the scheme has to say which one. The order below is ZATCA's own order, and the
 * 700 check comes before CRN because a commercial registration that begins with
 * 700 is a unified national number, not a commercial register.
 *
 * Nothing is invented: when the shop recorded no identifier, this returns
 * undefined and the invoice is refused by the tax rule rather than stamped with
 * a number that is not the buyer's.
 */
function buyerIdentificationFrom(
  identity: BuyerIdentity,
): { scheme: BuyerIdScheme; value: string } | undefined {
  if (identity.taxRegistrationNumber) return undefined;
  const clean = (value: string | null | undefined): string | undefined => {
    const trimmed = (value ?? '').replace(/[^A-Za-z0-9]/g, '');
    return trimmed === '' ? undefined : trimmed;
  };
  const crn = clean(identity.commercialRegisterNumber);
  if (crn) return { scheme: crn.startsWith('700') ? '700' : 'CRN', value: crn };
  const nationalId = clean(identity.nationalId);
  if (nationalId) return { scheme: 'NAT', value: nationalId };
  return undefined;
}

/**
 * The buyer as ZATCA's UBL profile names them.
 *
 * The buyer comes from the sale's own snapshot, never from the customer record
 * as it stands now: a credit note issued next month has to name the buyer the
 * original invoice named. A buyer without a VAT number is still a lawful buyer
 * of a standard invoice — ZATCA accepts another registered ID in its place — so
 * the number is left out rather than filled with an empty string, and the
 * commercial register number travels as the party's identification.
 */
export function zatcaBuyerFrom(identity: BuyerIdentity | null | undefined): ZatcaBuyerParty | undefined {
  if (!identity) return undefined;
  const address = identity.address;
  return {
    name: identity.name,
    ...(identity.taxRegistrationNumber ? { vatNumber: identity.taxRegistrationNumber } : {}),
    registrationNumber: identity.commercialRegisterNumber ?? undefined,
    identification: buyerIdentificationFrom(identity),
    nationalAddress: address
      ? {
          buildingNumber: address.buildingNumber ?? '',
          streetName: address.street ?? '',
          district: address.district ?? '',
          city: address.city ?? '',
          postalCode: address.postalCode ?? '',
          additionalNumber: address.additionalNumber ?? undefined,
          countryCode: address.countryCode,
        }
      : undefined,
  };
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
      // The number the customer reads is the invoice number from the shop's own
      // series, not the order's internal id.
      invoiceNumber: order.invoiceNumber ?? order.id,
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
      // What the sale was issued as, and the buyer it named. A simplified sale
      // carries neither, which is what ZATCA expects of a B2C document.
      invoiceKind: order.invoiceKind,
      buyer: zatcaBuyerFrom(order.buyer),
    });
    return outcome.recorded ? { recorded: true } : { recorded: false, reason: outcome.reason };
  } catch (error) {
    // The sale already completed. Log it and let the till print.
    console.error('[zatca] recording the invoice for order failed', input.order.id, error);
    return { recorded: false, reason: (error as Error).message };
  }
}
