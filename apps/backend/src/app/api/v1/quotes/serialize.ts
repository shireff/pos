import type { Quote } from '@packages/domain-sales';

export function serializeQuote(quote: Quote): Record<string, unknown> {
  return {
    id: quote.id,
    companyId: quote.companyId,
    branchId: quote.branchId,
    quoteNumber: quote.quoteNumber,
    customerId: quote.customerId,
    customerName: quote.customerName,
    createdByUserId: quote.createdByUserId,
    status: quote.status,
    validUntil: quote.validUntil,
    subtotalPiasters: quote.subtotalPiasters,
    discountTotalPiasters: quote.discountTotalPiasters,
    totalPiasters: quote.totalPiasters,
    convertedOrderId: quote.convertedOrderId,
    notes: quote.notes,
    createdAt: quote.createdAt,
    updatedAt: quote.updatedAt,
    lines: quote.lines,
  };
}
