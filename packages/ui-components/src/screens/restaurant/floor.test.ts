import { describe, expect, it } from 'vitest';
import { billLines, canClose, floorCards, isSeated, kitchenQueue, nextKitchenState } from './floor';
import type { FloorSlot, Ticket, TicketLine } from './api';

function aLine(overrides: Partial<TicketLine> = {}): TicketLine {
  return {
    key: 'l1',
    productId: 'p1',
    productVariantId: 'v1',
    name: 'كفتة',
    unitPricePiasters: 12000,
    quantity: 1,
    discountPiasters: 0,
    kitchenState: 'new',
    voidedAt: null,
    voidReason: null,
    voidedByUserId: null,
    lineTotalPiasters: 12000,
    ...overrides,
  };
}

function aTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: 't1',
    tableId: 'table-7',
    tableName: '٧',
    guests: 3,
    status: 'open',
    orderId: null,
    invoiceNumber: null,
    openedAt: '2026-12-12T19:30:00.000Z',
    closedAt: null,
    subtotalPiasters: 12000,
    discountPiasters: 0,
    grandTotalPiasters: 12000,
    paidPiasters: 0,
    duePiasters: 12000,
    lineCount: 1,
    kitchenOpenLines: 1,
    lines: [aLine()],
    payments: [],
    ...overrides,
  };
}

const slot = (ticket: Ticket | null): FloorSlot => ({
  table: { id: 'table-7', branchId: 'b1', name: '٧', seats: 4, zone: null, isActive: true },
  ticket,
});

describe('the floor as the screen shows it', () => {
  it('reads a table with a ticket as seated and one without as free', () => {
    const [seated, free] = floorCards([
      slot(aTicket()),
      { ...slot(null), table: { ...slot(null).table, id: 'table-9', name: '٩' } },
    ]);
    expect(isSeated(seated!)).toBe(true);
    expect(isSeated(free!)).toBe(false);
    expect(seated?.totalPiasters).toBe(12000);
    expect(free?.totalPiasters).toBe(0);
  });

  it('separates what still stands from what was taken back', () => {
    const ticket = aTicket({
      lines: [aLine(), aLine({ key: 'l2', voidedAt: '2026-12-12T19:40:00.000Z', voidReason: 'غلط' })],
    });
    const { live, voided } = billLines(ticket);
    expect(live.map((line) => line.key)).toEqual(['l1']);
    expect(voided.map((line) => line.voidReason)).toEqual(['غلط']);
  });

  it('counts only the dishes the kitchen still owes', () => {
    const ticket = aTicket({
      lines: [aLine(), aLine({ key: 'l2', kitchenState: 'ready' }), aLine({ key: 'l3', voidedAt: 'x' })],
    });
    expect(kitchenQueue(ticket).map((line) => line.key)).toEqual(['l1']);
  });

  it('refuses to offer a close on an empty or closed bill', () => {
    expect(canClose(null)).toBe(false);
    expect(canClose(aTicket({ lineCount: 0, lines: [] }))).toBe(false);
    expect(canClose(aTicket({ status: 'closed' }))).toBe(false);
    expect(canClose(aTicket())).toBe(true);
  });

  it('moves a kitchen line forward, and back if it was tapped by mistake', () => {
    expect(nextKitchenState(aLine())).toBe('ready');
    expect(nextKitchenState(aLine({ kitchenState: 'ready' }))).toBe('new');
  });
});
