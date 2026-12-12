import {
  addLine as addLineTo,
  createOpenInvoice,
  liveLines,
  totalsOf,
  type AddLineInput,
  type KitchenState,
  type OpenInvoice,
  type OpenInvoiceLine,
  type OpenInvoiceTotals,
} from '../aggregates/open-invoice';
import type { DiningTable } from './tables';

/**
 * A restaurant's ticket: the bill for one table, from the moment the guests sit
 * down until the money is taken.
 *
 * The ticket is the till's open invoice with a table on it, and that is the
 * whole point of the model: an open ticket is **not a sale**. Nothing is charged,
 * no stock moves, no revenue is booked, no ledger entry is written and no invoice
 * number is taken while the table is still eating. All of that happens once, at
 * the close, through the same sale command a counter sale uses — so a restaurant
 * cannot end up with a second way of taking money that the tax authority, the
 * stock and the ledger have never seen.
 *
 * Voiding a line is the one action worth spelling out. A waiter rings the wrong
 * dish, the customer sends it back: the line is marked void with the reason, and
 * from that moment it is worth nothing anywhere. It is out of the ticket's total,
 * it is not sent to the sale, it is not posted and it is not printed. It is kept
 * on the ticket, because a bill that silently loses a line is worse than one that
 * shows what was taken back and why.
 */
export type TicketStatus = 'open' | 'closed';

export interface RestaurantTicket {
  /** The bill itself: lines, payments and the table it belongs to. */
  readonly invoice: OpenInvoice;
  readonly status: TicketStatus;
  /** The sale this ticket became. Null while the table is still eating. */
  readonly orderId: string | null;
  /** The number the customer reads, taken at the close from the shop's series. */
  readonly invoiceNumber: string | null;
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly closedByUserId: string | null;
}

export class TicketRefusedError extends Error {
  public constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'TicketRefusedError';
  }
}

export interface OpenTicketInput {
  readonly table: DiningTable;
  readonly cashierId: string;
  readonly shiftSessionId?: string | null;
  readonly guests?: number | null;
  readonly now?: string;
  readonly id?: string;
}

/** Opens a ticket on a table. The caller has already proved the table is free. */
export function openTicket(input: OpenTicketInput): RestaurantTicket {
  const now = input.now ?? new Date().toISOString();
  const invoice = createOpenInvoice({
    branchId: input.table.branchId,
    cashierId: input.cashierId,
    companyId: input.table.companyId,
    shiftSessionId: input.shiftSessionId ?? null,
    tableId: input.table.id,
    tableName: input.table.name,
    guests: input.guests ?? null,
    now,
    id: input.id,
  });
  return {
    invoice,
    status: 'open',
    orderId: null,
    invoiceNumber: null,
    openedAt: now,
    closedAt: null,
    closedByUserId: null,
  };
}

function requireOpen(ticket: RestaurantTicket): void {
  if (ticket.status !== 'open') {
    throw new TicketRefusedError(
      'TICKET_CLOSED',
      `Ticket ${ticket.invoice.id} is closed; a closed ticket cannot be changed`,
    );
  }
}

function requireLine(ticket: RestaurantTicket, key: string): OpenInvoiceLine {
  const line = ticket.invoice.lines.find((candidate) => candidate.key === key);
  if (!line) {
    throw new TicketRefusedError('TICKET_LINE_UNKNOWN', `Ticket has no line ${key}`);
  }
  return line;
}

/** Adds a line to the ticket. A new line starts in the kitchen as `new`. */
export function addTicketLine(
  ticket: RestaurantTicket,
  input: AddLineInput,
  now?: string,
): RestaurantTicket {
  requireOpen(ticket);
  const withLine = addLineTo(ticket.invoice, input, now);
  // addLine merges a repeat scan into the line that already stands, so only a
  // genuinely new line needs its kitchen state set.
  const lines = withLine.lines.map((line) =>
    line.kitchenState === undefined ? { ...line, kitchenState: 'new' as KitchenState } : line,
  );
  return { ...ticket, invoice: { ...withLine, lines } };
}

/**
 * Voids a line: it stops being worth anything, and the reason is kept with it.
 *
 * Voiding is refused on a line that is already void (the second tap is a mistake,
 * not a second decision) and on a closed ticket, where the money has already been
 * taken and the way back is a return, with its own approval, not a void.
 */
export function voidTicketLine(
  ticket: RestaurantTicket,
  key: string,
  reason: string,
  now?: string,
  voidedByUserId?: string,
): RestaurantTicket {
  requireOpen(ticket);
  const line = requireLine(ticket, key);
  if (line.voidedAt !== undefined) {
    throw new TicketRefusedError('TICKET_LINE_ALREADY_VOID', 'That line is already void');
  }
  const trimmed = reason.trim();
  if (trimmed.length === 0) {
    throw new TicketRefusedError(
      'TICKET_VOID_REASON_REQUIRED',
      'A void has to say why: the reason is what the owner reads when the bill looks short',
    );
  }
  const at = now ?? new Date().toISOString();
  const lines = ticket.invoice.lines.map((candidate) => {
    if (candidate.key !== key) return candidate;
    // A voided line is not cooking: the kitchen state goes with the line.
    const { kitchenState: _cooking, ...rest } = candidate;
    return {
      ...rest,
      voidedAt: at,
      voidReason: trimmed,
      ...(voidedByUserId ? { voidedByUserId } : {}),
    };
  });
  return { ...ticket, invoice: { ...ticket.invoice, lines, updatedAt: at } };
}

/** Marks where the kitchen has got to with a line. */
export function setKitchenState(
  ticket: RestaurantTicket,
  key: string,
  state: KitchenState,
  now?: string,
): RestaurantTicket {
  requireOpen(ticket);
  const line = requireLine(ticket, key);
  if (line.voidedAt !== undefined) {
    throw new TicketRefusedError(
      'TICKET_LINE_VOID',
      'That line was voided; there is nothing in the kitchen to mark',
    );
  }
  const at = now ?? new Date().toISOString();
  const lines = ticket.invoice.lines.map((candidate) =>
    candidate.key === key ? { ...candidate, kitchenState: state } : candidate,
  );
  return { ...ticket, invoice: { ...ticket.invoice, lines, updatedAt: at } };
}

/** The money on the ticket, voided lines excluded. */
export function ticketTotals(ticket: RestaurantTicket): OpenInvoiceTotals {
  return totalsOf(ticket.invoice);
}

/** What the kitchen still has to send out, in the order it was rung. */
export function kitchenQueue(ticket: RestaurantTicket): OpenInvoiceLine[] {
  return liveLines(ticket.invoice).filter((line) => line.kitchenState !== 'ready');
}

/**
 * The lines the sale will carry, and nothing else.
 *
 * This is the one place the void becomes money: a voided line is not here, so it
 * cannot reach the sale, the stock movement, the ledger entry, the invoice or the
 * receipt. Everything downstream reads this list rather than the ticket's lines.
 */
export function saleLinesOf(ticket: RestaurantTicket): {
  productId: string;
  productVariantId: string;
  quantity: number;
  unitPricePiasters: number;
  discountAmountPiasters: number;
}[] {
  return liveLines(ticket.invoice).map((line) => ({
    productId: line.productId,
    productVariantId: line.productVariantId,
    quantity: line.quantity,
    unitPricePiasters: line.unitPricePiasters,
    discountAmountPiasters: line.discountPiasters,
  }));
}

/**
 * Whether the ticket can become a sale, and if not, what the waiter has to do.
 *
 * A ticket with nothing on it is not a bill; a ticket whose lines were all voided
 * is the same thing after a mistake. Either way the answer is a sentence a person
 * can act on rather than a silent close for zero.
 */
export function closeProblem(ticket: RestaurantTicket): string | null {
  if (ticket.status !== 'open') return 'This ticket is already closed';
  if (saleLinesOf(ticket).length === 0) {
    return 'There is nothing on this ticket to charge: add a line, or void the ticket off the floor';
  }
  return null;
}

/** Closes the ticket onto the sale it became. Refuses a close that has no sale. */
export function closeTicket(
  ticket: RestaurantTicket,
  closed: { orderId: string; invoiceNumber: string | null; closedByUserId: string; now?: string },
): RestaurantTicket {
  const problem = closeProblem(ticket);
  if (problem) throw new TicketRefusedError('TICKET_NOT_CLOSEABLE', problem);
  if (closed.orderId.trim().length === 0) {
    throw new TicketRefusedError('TICKET_CLOSE_NEEDS_SALE', 'A closed ticket has to name the sale it became');
  }
  const now = closed.now ?? new Date().toISOString();
  return {
    ...ticket,
    status: 'closed',
    orderId: closed.orderId,
    invoiceNumber: closed.invoiceNumber,
    closedAt: now,
    closedByUserId: closed.closedByUserId,
  };
}

/** What the floor list and the till's badge show for one open ticket. */
export interface TicketSummary {
  readonly id: string;
  readonly tableId: string;
  readonly tableName: string;
  readonly guests: number | null;
  readonly openedAt: string;
  readonly lineCount: number;
  readonly totalPiasters: number;
  /** How many live lines the kitchen has not marked ready. */
  readonly kitchenOpenLines: number;
  readonly status: TicketStatus;
}

export function summarizeTicket(ticket: RestaurantTicket): TicketSummary {
  const totals = ticketTotals(ticket);
  return {
    id: ticket.invoice.id,
    tableId: ticket.invoice.tableId ?? '',
    tableName: ticket.invoice.tableName ?? '',
    guests: ticket.invoice.guests ?? null,
    openedAt: ticket.openedAt,
    lineCount: totals.lineCount,
    totalPiasters: totals.grandTotalPiasters,
    kitchenOpenLines: ticket.status === 'open' ? kitchenQueue(ticket).length : 0,
    status: ticket.status,
  };
}
