import {
  summarizeTicket,
  ticketTotals,
  type DiningTable,
  type RestaurantTicket,
} from '@packages/domain-sales';
import { piastersForQuantity } from '@packages/shared-kernel';

export function serializeTable(table: DiningTable): Record<string, unknown> {
  return {
    id: table.id,
    branchId: table.branchId,
    name: table.name,
    seats: table.seats,
    zone: table.zone,
    isActive: table.isActive,
  };
}

/**
 * A ticket as the floor screen reads it.
 *
 * The totals come from the domain rather than being added up here: a voided line
 * has to be worth nothing in the response as well as in the sale, and the one
 * place that knows which lines count is the ticket itself.
 */
export function serializeTicket(ticket: RestaurantTicket): Record<string, unknown> {
  const totals = ticketTotals(ticket);
  const summary = summarizeTicket(ticket);
  return {
    id: ticket.invoice.id,
    tableId: ticket.invoice.tableId,
    tableName: ticket.invoice.tableName,
    guests: ticket.invoice.guests,
    status: ticket.status,
    orderId: ticket.orderId,
    invoiceNumber: ticket.invoiceNumber,
    openedAt: ticket.openedAt,
    closedAt: ticket.closedAt,
    closedByUserId: ticket.closedByUserId,
    shiftSessionId: ticket.invoice.shiftSessionId,
    subtotalPiasters: totals.subtotalPiasters,
    discountPiasters: totals.discountPiasters,
    grandTotalPiasters: totals.grandTotalPiasters,
    paidPiasters: totals.paidPiasters,
    duePiasters: totals.duePiasters,
    lineCount: totals.lineCount,
    kitchenOpenLines: summary.kitchenOpenLines,
    lines: ticket.invoice.lines.map((line) => ({
      key: line.key,
      productId: line.productId,
      productVariantId: line.productVariantId,
      name: line.name,
      unitPricePiasters: line.unitPricePiasters,
      quantity: line.quantity,
      discountPiasters: line.discountPiasters,
      kitchenState: line.kitchenState ?? null,
      voidedAt: line.voidedAt ?? null,
      voidReason: line.voidReason ?? null,
      voidedByUserId: line.voidedByUserId ?? null,
      // What this line is worth on the bill: zero once it is void, which is the
      // number the screen prints beside it.
      // The line's own money, by the one rounding rule the till uses: a voided
      // line is worth zero, and a weighed line is not multiplied by hand here.
      lineTotalPiasters: line.voidedAt
        ? 0
        : piastersForQuantity(line.quantity, line.unitPricePiasters) - line.discountPiasters,
    })),
    payments: ticket.invoice.payments.map((payment) => ({
      tenderType: payment.tenderType,
      amountPiasters: payment.amountPiasters,
    })),
  };
}
