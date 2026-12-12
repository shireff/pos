import { describe, it, expect, vi } from 'vitest';
import { CreateSaleCommand } from './use-cases';
import { makeRepos } from './sales.test-support';
import {
  AddTicketLineCommand,
  CloseTicketCommand,
  CreateDiningTableCommand,
  FloorQuery,
  OpenTicketCommand,
  SetKitchenStateCommand,
  VoidTicketLineCommand,
} from './use-cases/restaurant';
import type { DiningTableRepository, RestaurantTicketRepository } from './ports';
import type { DiningTable, RestaurantTicket } from '@packages/domain-sales';

/**
 * The restaurant's use cases, against the real sale command.
 *
 * The sale command here is the one the till uses, with the same in-memory
 * repositories the sales tests use, and the warehouse holds no stock at all. That
 * is the point of the run: a table's bill has to be sellable in a shop that has
 * nothing on a shelf, and the void has to be invisible to everything the sale
 * writes.
 */

function inMemoryTables(seed: DiningTable[] = []): DiningTableRepository & { saved: DiningTable[] } {
  const store = new Map(seed.map((table) => [table.id, table]));
  const saved: DiningTable[] = [];
  return {
    saved,
    findById: vi.fn((id: string, companyId: string) => {
      const table = store.get(id);
      return Promise.resolve(table && table.companyId === companyId ? table : null);
    }),
    findByBranch: vi.fn((companyId: string, branchId: string) =>
      Promise.resolve(
        [...store.values()].filter((t) => t.companyId === companyId && t.branchId === branchId),
      ),
    ),
    save: vi.fn((table: DiningTable) => {
      store.set(table.id, table);
      saved.push(table);
      return Promise.resolve();
    }),
  };
}

function inMemoryTickets(): RestaurantTicketRepository & { saved: RestaurantTicket[] } {
  const store = new Map<string, RestaurantTicket>();
  const saved: RestaurantTicket[] = [];
  return {
    saved,
    findById: vi.fn((id: string, companyId: string) => {
      const ticket = store.get(id);
      return Promise.resolve(ticket && ticket.invoice.companyId === companyId ? ticket : null);
    }),
    findOpenByTable: vi.fn((companyId: string, tableId: string) => {
      for (const ticket of store.values()) {
        if (
          ticket.invoice.companyId === companyId &&
          ticket.invoice.tableId === tableId &&
          ticket.status === 'open'
        ) {
          return Promise.resolve(ticket);
        }
      }
      return Promise.resolve(null);
    }),
    findOpenByBranch: vi.fn((companyId: string, branchId: string) =>
      Promise.resolve(
        [...store.values()].filter(
          (t) =>
            t.invoice.companyId === companyId &&
            t.invoice.branchId === branchId &&
            t.status === 'open',
        ),
      ),
    ),
    save: vi.fn((ticket: RestaurantTicket) => {
      store.set(ticket.invoice.id, ticket);
      saved.push(ticket);
      return Promise.resolve();
    }),
  };
}

function saleCommand(repos: ReturnType<typeof makeRepos>): CreateSaleCommand {
  return new CreateSaleCommand(
    repos.orderRepo,
    repos.stockMovementRepo,
    repos.stockItemRepo,
    repos.batchRepo,
    repos.bundlePort,
    repos.loyaltyPort,
  );
}

const COMPANY = 'c1';
const BRANCH = 'b1';

async function aFloor() {
  const tables = inMemoryTables();
  const tickets = inMemoryTickets();
  const table = await new CreateDiningTableCommand(tables).execute({
    companyId: COMPANY,
    branchId: BRANCH,
    name: '٧',
    seats: 4,
  });
  return { tables, tickets, table };
}

async function aTicketWithThreeLines() {
  const floor = await aFloor();
  const open = new OpenTicketCommand(floor.tables, floor.tickets);
  const add = new AddTicketLineCommand(floor.tickets);
  const ticket = await open.execute({
    companyId: COMPANY,
    cashierId: 'k1',
    tableId: floor.table.id,
    guests: 3,
  });
  let current = ticket;
  for (const line of [
    { productVariantId: 'v-kofta', productId: 'p-kofta', name: 'كفتة', unitPricePiasters: 12000 },
    { productVariantId: 'v-rice', productId: 'p-rice', name: 'أرز', unitPricePiasters: 3000 },
    { productVariantId: 'v-tea', productId: 'p-tea', name: 'شاي', unitPricePiasters: 1500 },
  ]) {
    current = await add.execute({ companyId: COMPANY, ticketId: current.invoice.id, line });
  }
  return { ...floor, ticket: current, open, add };
}

describe('the floor', () => {
  it('is a list of tables the owner set up, each with its ticket or nothing', async () => {
    const { tables, tickets, table } = await aFloor();
    await new OpenTicketCommand(tables, tickets).execute({
      companyId: COMPANY,
      cashierId: 'k1',
      tableId: table.id,
      guests: 2,
    });
    const floor = await new FloorQuery(tables, tickets).execute({
      companyId: COMPANY,
      branchId: BRANCH,
    });
    expect(floor).toHaveLength(1);
    expect(floor[0]?.table.name).toBe('٧');
    expect(floor[0]?.ticket?.invoice.tableName).toBe('٧');
  });

  it('refuses a second ticket on the same table', async () => {
    const { tables, tickets, table } = await aFloor();
    const open = new OpenTicketCommand(tables, tickets);
    await open.execute({ companyId: COMPANY, cashierId: 'k1', tableId: table.id });
    await expect(
      open.execute({ companyId: COMPANY, cashierId: 'k2', tableId: table.id }),
    ).rejects.toThrow(/already has an open ticket/);
  });

  it('refuses a table that is out of service', async () => {
    const { tables, tickets, table } = await aFloor();
    await tables.save({ ...table, isActive: false });
    await expect(
      new OpenTicketCommand(tables, tickets).execute({
        companyId: COMPANY,
        cashierId: 'k1',
        tableId: table.id,
      }),
    ).rejects.toThrow(/out of service/);
  });

  it('refuses a table from another shop', async () => {
    const { tables, tickets, table } = await aFloor();
    await expect(
      new OpenTicketCommand(tables, tickets).execute({
        companyId: 'other-company',
        cashierId: 'k1',
        tableId: table.id,
      }),
    ).rejects.toThrow(/No table/);
  });
});

describe('a ticket', () => {
  it('writes nothing a sale writes: no order, no stock movement, no invoice number', async () => {
    const { ticket } = await aTicketWithThreeLines();
    expect(ticket.status).toBe('open');
    expect(ticket.orderId).toBeNull();
    expect(ticket.invoiceNumber).toBeNull();
    expect(ticket.invoice.lines).toHaveLength(3);
  });

  it('marks a line ready for the kitchen, and back to new if it was a mistake', async () => {
    const { tickets, ticket } = await aTicketWithThreeLines();
    const kitchen = new SetKitchenStateCommand(tickets);
    const key = ticket.invoice.lines[0]!.key;
    const ready = await kitchen.execute({
      companyId: COMPANY,
      ticketId: ticket.invoice.id,
      lineKey: key,
      state: 'ready',
    });
    expect(ready.invoice.lines[0]?.kitchenState).toBe('ready');
    const back = await kitchen.execute({
      companyId: COMPANY,
      ticketId: ticket.invoice.id,
      lineKey: key,
      state: 'new',
    });
    expect(back.invoice.lines[0]?.kitchenState).toBe('new');
  });
});

describe('closing a ticket', () => {
  it('sells only the lines that still stand, names the table, and needs no stock', async () => {
    const { tickets, ticket } = await aTicketWithThreeLines();
    const voided = await new VoidTicketLineCommand(tickets).execute({
      companyId: COMPANY,
      ticketId: ticket.invoice.id,
      lineKey: ticket.invoice.lines[0]!.key,
      reason: 'العميل غيّر طلبه',
      voidedByUserId: 'k1',
    });
    expect(voided.invoice.lines).toHaveLength(3);

    // A shop with nothing on a shelf: the stock guard would refuse a real
    // deduction, so this passing is the proof that a table's bill moves no stock.
    const repos = makeRepos({ stockOnHand: 0 });
    const { order } = await new CloseTicketCommand(tickets, saleCommand(repos)).execute({
      companyId: COMPANY,
      ticketId: ticket.invoice.id,
      closedByUserId: 'k1',
      warehouseId: 'w1',
      clientTxnId: `restaurant-close-${ticket.invoice.id}`,
      payments: [{ tenderType: 'cash', amountPiasters: 4500 }],
    });

    // 30.00 أرز + 15.00 شاي; the 120.00 كفتة is gone.
    expect(order.grandTotalPiasters).toBe(4500);
    expect(order.lines).toHaveLength(2);
    expect(order.lines.map((line) => line.productVariantId)).toEqual(['v-rice', 'v-tea']);
    expect(order.tableId).toBe(ticket.invoice.tableId);
    expect(order.tableName).toBe('٧');
    expect(repos.stockMovementRepo.append).not.toHaveBeenCalled();
    expect(repos.stockItemRepo.save).not.toHaveBeenCalled();
  });

  it('closes the ticket onto the sale it became', async () => {
    const { tickets, ticket } = await aTicketWithThreeLines();
    const repos = makeRepos();
    const { ticket: closed, order } = await new CloseTicketCommand(tickets, saleCommand(repos)).execute({
      companyId: COMPANY,
      ticketId: ticket.invoice.id,
      closedByUserId: 'k1',
      warehouseId: 'w1',
      clientTxnId: 'txn-restaurant-1',
      payments: [{ tenderType: 'cash', amountPiasters: 18000 }],
    });
    expect(closed.status).toBe('closed');
    expect(closed.orderId).toBe(order.id);
    expect(closed.closedByUserId).toBe('k1');
    // The table is free again: no open ticket is left on it.
    expect(
      await tickets.findOpenByTable(COMPANY, ticket.invoice.tableId ?? ''),
    ).toBeNull();
  });

  it('refuses a close with no tender and leaves the table sitting', async () => {
    const { tickets, ticket } = await aTicketWithThreeLines();
    const repos = makeRepos();
    await expect(
      new CloseTicketCommand(tickets, saleCommand(repos)).execute({
        companyId: COMPANY,
        ticketId: ticket.invoice.id,
        closedByUserId: 'k1',
        warehouseId: 'w1',
        clientTxnId: 'txn-restaurant-2',
        payments: [],
      }),
    ).rejects.toThrow(/no tender was given/);
    expect(repos.orderRepo.save).not.toHaveBeenCalled();
    expect(await tickets.findOpenByTable(COMPANY, ticket.invoice.tableId ?? '')).not.toBeNull();
  });

  it('refuses a tender that does not cover the bill', async () => {
    const { tickets, ticket } = await aTicketWithThreeLines();
    const repos = makeRepos();
    await expect(
      new CloseTicketCommand(tickets, saleCommand(repos)).execute({
        companyId: COMPANY,
        ticketId: ticket.invoice.id,
        closedByUserId: 'k1',
        warehouseId: 'w1',
        clientTxnId: 'txn-restaurant-3',
        payments: [{ tenderType: 'cash', amountPiasters: 10000 }],
      }),
    ).rejects.toThrow(/Tender sum/);
    expect(await tickets.findOpenByTable(COMPANY, ticket.invoice.tableId ?? '')).not.toBeNull();
  });

  it('refuses to close the same ticket twice', async () => {
    const { tickets, ticket } = await aTicketWithThreeLines();
    const close = new CloseTicketCommand(tickets, saleCommand(makeRepos()));
    await close.execute({
      companyId: COMPANY,
      ticketId: ticket.invoice.id,
      closedByUserId: 'k1',
      warehouseId: 'w1',
      clientTxnId: 'txn-restaurant-4',
      payments: [{ tenderType: 'cash', amountPiasters: 18000 }],
    });
    await expect(
      close.execute({
        companyId: COMPANY,
        ticketId: ticket.invoice.id,
        closedByUserId: 'k1',
        warehouseId: 'w1',
        clientTxnId: 'txn-restaurant-5',
        payments: [{ tenderType: 'cash', amountPiasters: 18000 }],
      }),
    ).rejects.toThrow(/already closed/);
  });

  it('refuses a ticket whose every line was voided, rather than selling zero', async () => {
    const { tickets, ticket } = await aTicketWithThreeLines();
    const voidLine = new VoidTicketLineCommand(tickets);
    for (const line of ticket.invoice.lines) {
      await voidLine.execute({
        companyId: COMPANY,
        ticketId: ticket.invoice.id,
        lineKey: line.key,
        reason: 'غلط في الطلب',
        voidedByUserId: 'k1',
      });
    }
    await expect(
      new CloseTicketCommand(tickets, saleCommand(makeRepos())).execute({
        companyId: COMPANY,
        ticketId: ticket.invoice.id,
        closedByUserId: 'k1',
        warehouseId: 'w1',
        clientTxnId: 'txn-restaurant-6',
        payments: [{ tenderType: 'cash', amountPiasters: 1 }],
      }),
    ).rejects.toThrow(/nothing on this ticket to charge/);
  });
});
