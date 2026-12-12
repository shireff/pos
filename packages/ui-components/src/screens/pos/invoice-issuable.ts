/**
 * When the till may offer the A4 invoice (Printing.md §1.3, §9.4).
 *
 * A standard tax invoice names the buyer. A sale recorded as standard without a
 * buyer identity is exactly the defect the buyer block exists to prevent, so the
 * till does not offer the sheet at all rather than printing a tax invoice with a
 * blank where the buyer belongs. The check is a pure function so the screen, and
 * the test, ask the same question: it is about the sale, not about who is looking.
 *
 * A simplified sale prints the receipt it always printed. An older sale that
 * predates the distinction has no kind, and is treated as simplified for the same
 * reason: that is what the till gave the customer.
 */
export interface InvoiceIssuableOrder {
  readonly invoiceKind?: 'standard' | 'simplified' | null;
  readonly buyer?: {
    readonly name?: string | null;
    readonly taxRegistrationNumber?: string | null;
    readonly commercialRegisterNumber?: string | null;
    readonly nationalId?: string | null;
  } | null;
}

export function invoiceIssuable(order: InvoiceIssuableOrder | null | undefined): boolean {
  if (!order) return false;
  if (order.invoiceKind !== 'standard') return false;
  const buyer = order.buyer;
  if (!buyer) return false;
  // A name is the least a standard invoice can carry: the other identifiers are
  // optional, and a row of blanks under "buyer" is worse than no block.
  return (buyer.name ?? '').trim() !== '';
}
