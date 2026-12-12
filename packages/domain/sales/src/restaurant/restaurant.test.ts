import { describe, expect, it } from 'vitest';
import { reconstituteOpenInvoice, totalsOf } from '../aggregates/open-invoice';
import {
  createDiningTable,
  floorOf,
  ticketOnTable,
  updateDiningTable,
  type DiningTable,
} from './tables';
import {
  addTicketLine,
  closeProblem,
  closeTicket,
  kitchenQueue,
  openTicket,
  saleLinesOf,
  setKitchenState,
  summarizeTicket,
  ticketTotals,
  voidTicketLine,
  type RestaurantTicket,
} from './ticket';

const NOW = '2026-12-12T19:30:00.000Z';

function aTable(overrides: Partial<Parameters<typeof createDiningTable>[0]> = {}): DiningTable {
  return createDiningTable({
    companyId: 'c1',
    branchId: 'b1',
    name: '٧',
    seats: 4,
    now: NOW,
    id: 'table-7',
    ...overrides,
  });
}

function aTicket(table = aTable()): RestaurantTicket {
  return openTicket({ table, cashierId: 'cashier-1', guests: 3, now: NOW, id: 'ticket-1' });
}

function withThreeLines(ticket = aTicket()): RestaurantTicket {
  let current = ticket;
  for (const [index, line] of [
    { productVariantId: 'v-kofta', productId: 'p-kofta', name: 'كفتة', unitPricePiasters: 12000 },
    { productVariantId: 'v-rice', productId: 'p-rice', name: 'أرز', unitPricePiasters: 3000 },
    { productVariantId: 'v-tea', productId: 'p-tea', name: 'شاي', unitPricePiasters: 1500 },
  ].entries()) {
    current = addTicketLine(current, { ...line, quantity: index === 2 ? 2 : 1 }, NOW);
  }
  return current;
}

describe('a table', () => {
  it('is named the way the floor calls it, and seats people', () => {
    const table = aTable();
    expect(table.name).toBe('٧');
    expect(table.seats).toBe(4);
    expect(table.isActive).toBe(true);
  });

  it('refuses to exist without a name the staff can call', () => {
    expect(() => aTable({ name: '   ' })).toThrow(/name the floor calls it/);
  });

  it('refuses a seat count that is not a real table', () => {
    expect(() => aTable({ seats: 0 })).toThrow(/seats between 1 and 40/);
    expect(() => aTable({ seats: 2.5 })).toThrow(/seats between 1 and 40/);
  });

  it('can be taken out of service without losing its history', () => {
    const closed = updateDiningTable(aTable(), { isActive: false, now: NOW });
    expect(closed.isActive).toBe(false);
    expect(closed.id).toBe('table-7');
  });

  it('holds at most one open ticket', () => {
    const table = aTable();
    const tickets = [aTicket(table)];
    expect(ticketOnTable(tickets, table.id, (t) => t.invoice.tableId ?? null)?.invoice.id).toBe(
      'ticket-1',
    );
    expect(ticketOnTable(tickets, 'table-9', (t) => t.invoice.tableId ?? null)).toBeNull();
  });
});

describe('an open ticket', () => {
  it('is not a sale: no number, no money, nothing sold', () => {
    const ticket = aTicket();
    expect(ticket.status).toBe('open');
    expect(ticket.orderId).toBeNull();
    expect(ticket.invoiceNumber).toBeNull();
    expect(ticketTotals(ticket).grandTotalPiasters).toBe(0);
    expect(ticket.invoice.tableName).toBe('٧');
  });

  it('carries the table and the guests on the bill', () => {
    const ticket = aTicket();
    expect(ticket.invoice.tableId).toBe('table-7');
    expect(ticket.invoice.guests).toBe(3);
  });

  it('adds up the lines the guests ordered', () => {
    const ticket = withThreeLines();
    // 120 + 30 + 2 x 15 = 180.00
    expect(ticketTotals(ticket).grandTotalPiasters).toBe(18000);
    expect(ticketTotals(ticket).lineCount).toBe(3);
    expect(ticketTotals(ticket).quantityCount).toBe(4);
  });

  it('starts every new line in the kitchen as new', () => {
    const ticket = withThreeLines();
    expect(ticket.invoice.lines.map((line) => line.kitchenState)).toEqual(['new', 'new', 'new']);
    expect(kitchenQueue(ticket)).toHaveLength(3);
  });

  it('merges a second order of the same dish into the line already standing', () => {
    const ticket = addTicketLine(
      withThreeLines(),
      { productVariantId: 'v-rice', productId: 'p-rice', name: 'أرز', unitPricePiasters: 3000 },
      NOW,
    );
    expect(ticket.invoice.lines).toHaveLength(3);
    expect(ticket.invoice.lines[1]?.quantity).toBe(2);
  });
});

describe('voiding a line', () => {
  it('takes the money off the ticket', () => {
    const ticket = withThreeLines();
    const voided = voidTicketLine(ticket, ticket.invoice.lines[0]!.key, 'العميل غيّر طلبه', NOW);
    // 180.00 less the 120.00 كفتة
    expect(ticketTotals(voided).grandTotalPiasters).toBe(6000);
    expect(ticketTotals(voided).lineCount).toBe(2);
  });

  it('keeps the line, with the reason, so the bill still shows what was taken back', () => {
    const ticket = withThreeLines();
    const voided = voidTicketLine(ticket, ticket.invoice.lines[0]!.key, 'غلط في الطلب', NOW);
    const line = voided.invoice.lines[0]!;
    expect(line.voidedAt).toBe(NOW);
    expect(line.voidReason).toBe('غلط في الطلب');
    expect(line.kitchenState).toBeUndefined();
  });

  it('takes the line out of what the sale will carry, so nothing is charged for it', () => {
    const ticket = withThreeLines();
    const voided = voidTicketLine(ticket, ticket.invoice.lines[0]!.key, 'مرتجع', NOW);
    expect(saleLinesOf(voided).map((line) => line.productVariantId)).toEqual(['v-rice', 'v-tea']);
    expect(kitchenQueue(voided).map((line) => line.productVariantId)).toEqual(['v-rice', 'v-tea']);
  });

  it('refuses a void with no reason', () => {
    const ticket = withThreeLines();
    expect(() => voidTicketLine(ticket, ticket.invoice.lines[0]!.key, '  ', NOW)).toThrow(
      /has to say why/,
    );
  });

  it('refuses to void the same line twice', () => {
    const ticket = withThreeLines();
    const once = voidTicketLine(ticket, ticket.invoice.lines[0]!.key, 'غلط', NOW);
    expect(() => voidTicketLine(once, once.invoice.lines[0]!.key, 'غلط تاني', NOW)).toThrow(
      /already void/,
    );
  });

  it('treats a re-order of a voided dish as a new line, not a resurrection', () => {
    const ticket = withThreeLines();
    const voided = voidTicketLine(ticket, ticket.invoice.lines[0]!.key, 'غلط', NOW);
    const reordered = addTicketLine(
      voided,
      { productVariantId: 'v-kofta', productId: 'p-kofta', name: 'كفتة', unitPricePiasters: 12000 },
      NOW,
    );
    expect(reordered.invoice.lines).toHaveLength(4);
    expect(ticketTotals(reordered).grandTotalPiasters).toBe(18000);
  });

  it('survives a reload with the void intact', () => {
    const ticket = withThreeLines();
    const voided = voidTicketLine(ticket, ticket.invoice.lines[1]!.key, 'مش نضيف', NOW);
    const reloaded = reconstituteOpenInvoice(JSON.parse(JSON.stringify(voided.invoice)));
    expect(reloaded).not.toBeNull();
    expect(totalsOf(reloaded!).grandTotalPiasters).toBe(15000);
    expect(reloaded!.lines[1]?.voidReason).toBe('مش نضيف');
  });
});

describe('the kitchen', () => {
  it('reports what is still cooking until a waiter marks it ready', () => {
    const ticket = withThreeLines();
    const ready = setKitchenState(ticket, ticket.invoice.lines[0]!.key, 'ready', NOW);
    expect(kitchenQueue(ready).map((line) => line.productVariantId)).toEqual(['v-rice', 'v-tea']);
    expect(summarizeTicket(ready).kitchenOpenLines).toBe(2);
  });

  it('has nothing to mark on a voided line', () => {
    const ticket = withThreeLines();
    const voided = voidTicketLine(ticket, ticket.invoice.lines[0]!.key, 'غلط', NOW);
    expect(() => setKitchenState(voided, voided.invoice.lines[0]!.key, 'ready', NOW)).toThrow(
      /nothing in the kitchen to mark/,
    );
  });
});

describe('closing a ticket', () => {
  it('refuses a ticket with nothing on it', () => {
    expect(closeProblem(aTicket())).toMatch(/nothing on this ticket to charge/);
  });

  it('refuses a ticket whose every line was voided', () => {
    let ticket = aTicket();
    ticket = addTicketLine(
      ticket,
      { productVariantId: 'v-tea', productId: 'p-tea', name: 'شاي', unitPricePiasters: 1500 },
      NOW,
    );
    ticket = voidTicketLine(ticket, ticket.invoice.lines[0]!.key, 'غلط', NOW);
    expect(closeProblem(ticket)).toMatch(/nothing on this ticket to charge/);
  });

  it('names the sale it became, and refuses to close twice', () => {
    const ticket = withThreeLines();
    const closed = closeTicket(ticket, {
      orderId: 'order-1',
      invoiceNumber: 'INV-2026-0001',
      closedByUserId: 'cashier-1',
      now: NOW,
    });
    expect(closed.status).toBe('closed');
    expect(closed.orderId).toBe('order-1');
    expect(closed.invoiceNumber).toBe('INV-2026-0001');
    expect(() =>
      closeTicket(closed, {
        orderId: 'order-2',
        invoiceNumber: 'INV-2026-0002',
        closedByUserId: 'cashier-1',
        now: NOW,
      }),
    ).toThrow(/already closed/);
  });

  it('cannot be changed once closed', () => {
    const closed = closeTicket(withThreeLines(), {
      orderId: 'order-1',
      invoiceNumber: null,
      closedByUserId: 'cashier-1',
      now: NOW,
    });
    expect(() =>
      addTicketLine(
        closed,
        { productVariantId: 'v-x', productId: 'p-x', name: 'x', unitPricePiasters: 100 },
        NOW,
      ),
    ).toThrow(/closed ticket cannot be changed/);
  });
});

describe('the floor', () => {
  it('shows each table with the ticket sitting on it', () => {
    const seven = aTable();
    const nine = aTable({ id: 'table-9', name: '٩', seats: 2 });
    const slots = floorOf([seven, nine], [aTicket(seven)], (t) => t.invoice.tableId ?? null);
    expect(slots.map((slot) => slot.table.name)).toEqual(['٧', '٩']);
    expect(slots[0]?.ticket?.invoice.id).toBe('ticket-1');
    expect(slots[1]?.ticket).toBeNull();
  });
});
