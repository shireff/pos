import type { FloorSlot, Ticket, TicketLine } from './api';

/**
 * What the floor shows, worked out from what the server said.
 *
 * Kept apart from the screen so the rules a waiter relies on can be read and
 * tested without a browser: a table is free or it is not, a voided line is worth
 * nothing, and a bill can only be closed when there is something on it.
 */
export interface FloorCard {
  tableId: string;
  name: string;
  seats: number;
  zone: string | null;
  isActive: boolean;
  ticketId: string | null;
  totalPiasters: number;
  lineCount: number;
  kitchenOpenLines: number;
}

export function floorCards(slots: readonly FloorSlot[]): FloorCard[] {
  return slots.map((slot) => ({
    tableId: slot.table.id,
    name: slot.table.name,
    seats: slot.table.seats,
    zone: slot.table.zone,
    isActive: slot.table.isActive,
    ticketId: slot.ticket?.id ?? null,
    totalPiasters: slot.ticket?.grandTotalPiasters ?? 0,
    lineCount: slot.ticket?.lineCount ?? 0,
    kitchenOpenLines: slot.ticket?.kitchenOpenLines ?? 0,
  }));
}

/** A table with a ticket is seated; one without is free to take guests. */
export function isSeated(card: FloorCard): boolean {
  return card.ticketId !== null;
}

/** The lines still on the bill, and the ones taken back, in the order they were rung. */
export function billLines(ticket: Ticket | null): {
  live: TicketLine[];
  voided: TicketLine[];
} {
  if (!ticket) return { live: [], voided: [] };
  const live: TicketLine[] = [];
  const voided: TicketLine[] = [];
  for (const line of ticket.lines) {
    if (line.voidedAt) voided.push(line);
    else live.push(line);
  }
  return { live, voided };
}

/**
 * Whether the close button should do anything.
 *
 * The server refuses a close with nothing on the bill and a close that is not
 * covered by a tender; the screen says the same thing before the waiter taps, so
 * a table does not sit waiting while a request comes back saying no.
 */
export function canClose(ticket: Ticket | null): boolean {
  if (!ticket) return false;
  if (ticket.status !== 'open') return false;
  return ticket.lineCount > 0;
}

/** The state a kitchen tap moves a line to: a line that is ready can go back. */
export function nextKitchenState(line: TicketLine): 'new' | 'ready' {
  return line.kitchenState === 'ready' ? 'new' : 'ready';
}

/** The dishes the kitchen still owes, which is what the floor counts. */
export function kitchenQueue(ticket: Ticket | null): TicketLine[] {
  return billLines(ticket).live.filter((line) => line.kitchenState !== 'ready');
}
