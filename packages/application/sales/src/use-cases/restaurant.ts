import {
  closeProblem,
  closeTicket,
  openTicket,
  saleLinesOf,
  setKitchenState,
  ticketTotals,
  addTicketLine,
  voidTicketLine,
  type AddLineInput,
  type DiningTable,
  type KitchenState,
  type RestaurantTicket,
  type TicketStatus,
  createDiningTable,
  floorOf,
  updateDiningTable,
  TicketRefusedError,
  TableRefusedError,
  summarizeTicket,
  type TicketSummary,
} from '@packages/domain-sales';
import type {
  CreateSaleInput,
  CreateSalePaymentInput,
  CreateSaleResult,
} from './index';
import type { DiningTableRepository, RestaurantTicketRepository } from '../ports';

/**
 * The restaurant's own use cases: a floor of tables, one open ticket per table,
 * and the single moment a ticket becomes a sale.
 *
 * Everything here is small because the hard rules live in the domain: this layer
 * loads, refuses, and saves. The refusals are coded so the floor screen can say
 * what happened in the shop's own language instead of showing a status code.
 */

/** The sale command, as this layer needs it: one method, the same one the till uses. */
export interface SaleWriter {
  execute(input: CreateSaleInput): Promise<CreateSaleResult>;
}

export class CreateDiningTableCommand {
  public constructor(private readonly tables: DiningTableRepository) {}

  public async execute(input: {
    companyId: string;
    branchId: string;
    name: string;
    seats?: number;
    zone?: string | null;
  }): Promise<DiningTable> {
    const table = createDiningTable({
      companyId: input.companyId,
      branchId: input.branchId,
      name: input.name,
      seats: input.seats,
      zone: input.zone ?? null,
    });
    await this.tables.save(table);
    return table;
  }
}

export class UpdateDiningTableCommand {
  public constructor(private readonly tables: DiningTableRepository) {}

  public async execute(input: {
    companyId: string;
    tableId: string;
    name?: string;
    seats?: number;
    zone?: string | null;
    isActive?: boolean;
  }): Promise<DiningTable> {
    const table = await this.tables.findById(input.tableId, input.companyId);
    if (!table) throw new TableRefusedError('TABLE_NOT_FOUND', `No table ${input.tableId}`);
    const updated = updateDiningTable(table, {
      name: input.name,
      seats: input.seats,
      zone: input.zone,
      isActive: input.isActive,
    });
    await this.tables.save(updated);
    return updated;
  }
}

/** The floor: every table, with the ticket on it or nothing. */
export class FloorQuery {
  public constructor(
    private readonly tables: DiningTableRepository,
    private readonly tickets: RestaurantTicketRepository,
  ) {}

  public async execute(input: {
    companyId: string;
    branchId: string;
  }): Promise<Array<{ table: DiningTable; ticket: RestaurantTicket | null }>> {
    const [tables, open] = await Promise.all([
      this.tables.findByBranch(input.companyId, input.branchId),
      this.tickets.findOpenByBranch(input.companyId, input.branchId),
    ]);
    return floorOf(tables, open, (ticket) => ticket.invoice.tableId ?? null);
  }
}

/**
 * Seats guests at a table and opens their bill.
 *
 * Refused when the table is already holding a ticket: two bills for one table is
 * how a table gets charged twice, and the answer has to be the bill that already
 * exists, not a second one.
 */
export class OpenTicketCommand {
  public constructor(
    private readonly tables: DiningTableRepository,
    private readonly tickets: RestaurantTicketRepository,
  ) {}

  public async execute(input: {
    companyId: string;
    cashierId: string;
    tableId: string;
    guests?: number | null;
    shiftSessionId?: string | null;
  }): Promise<RestaurantTicket> {
    const table = await this.tables.findById(input.tableId, input.companyId);
    if (!table) throw new TableRefusedError('TABLE_NOT_FOUND', `No table ${input.tableId}`);
    if (!table.isActive) {
      throw new TableRefusedError('TABLE_INACTIVE', `Table ${table.name} is out of service`);
    }
    const existing = await this.tickets.findOpenByTable(input.companyId, table.id);
    if (existing) {
      throw new TableRefusedError(
        'TABLE_HAS_OPEN_TICKET',
        `Table ${table.name} already has an open ticket (${existing.invoice.id}); add to it or close it`,
      );
    }
    const ticket = openTicket({
      table,
      cashierId: input.cashierId,
      guests: input.guests ?? null,
      shiftSessionId: input.shiftSessionId ?? null,
    });
    await this.tickets.save(ticket);
    return ticket;
  }
}

/** Loads the ticket or refuses with the code the floor screen knows. */
async function loadTicket(
  tickets: RestaurantTicketRepository,
  companyId: string,
  ticketId: string,
): Promise<RestaurantTicket> {
  const ticket = await tickets.findById(ticketId, companyId);
  if (!ticket) throw new TicketRefusedError('TICKET_NOT_FOUND', `No ticket ${ticketId}`);
  return ticket;
}

export class AddTicketLineCommand {
  public constructor(private readonly tickets: RestaurantTicketRepository) {}

  public async execute(input: {
    companyId: string;
    ticketId: string;
    line: AddLineInput;
  }): Promise<RestaurantTicket> {
    const ticket = await loadTicket(this.tickets, input.companyId, input.ticketId);
    const updated = addTicketLine(ticket, input.line);
    await this.tickets.save(updated);
    return updated;
  }
}

export class VoidTicketLineCommand {
  public constructor(private readonly tickets: RestaurantTicketRepository) {}

  public async execute(input: {
    companyId: string;
    ticketId: string;
    lineKey: string;
    reason: string;
    voidedByUserId: string;
  }): Promise<RestaurantTicket> {
    const ticket = await loadTicket(this.tickets, input.companyId, input.ticketId);
    const updated = voidTicketLine(ticket, input.lineKey, input.reason, undefined, input.voidedByUserId);
    await this.tickets.save(updated);
    return updated;
  }
}

export class SetKitchenStateCommand {
  public constructor(private readonly tickets: RestaurantTicketRepository) {}

  public async execute(input: {
    companyId: string;
    ticketId: string;
    lineKey: string;
    state: KitchenState;
  }): Promise<RestaurantTicket> {
    const ticket = await loadTicket(this.tickets, input.companyId, input.ticketId);
    const updated = setKitchenState(ticket, input.lineKey, input.state);
    await this.tickets.save(updated);
    return updated;
  }
}

export interface CloseTicketInput {
  companyId: string;
  ticketId: string;
  closedByUserId: string;
  warehouseId: string;
  /** From the till's own counter: a retry of the same close must not sell twice. */
  clientTxnId: string;
  /** The tender the guests paid with. Empty uses the payments already on the ticket. */
  payments: CreateSalePaymentInput[];
  customerId?: string | null;
  customerName?: string | null;
  invoiceKind?: CreateSaleInput['invoiceKind'];
  buyer?: CreateSaleInput['buyer'];
  market?: CreateSaleInput['market'];
  sellerTaxNumber?: string | null;
}

export interface CloseTicketResult {
  ticket: RestaurantTicket;
  order: CreateSaleResult['order'];
}

/**
 * Turns the table's bill into the one sale it is worth.
 *
 * The sale goes through the same command a counter sale uses, so tax, tenders,
 * the invoice series and the ledger are the same rules — a restaurant does not
 * get a second way of taking money. What is different is only what the restaurant
 * knows: the table is named on the sale, and the lines move no stock, because the
 * kitchen took the stock when it cooked and this is the bill for the table.
 */
export class CloseTicketCommand {
  public constructor(
    private readonly tickets: RestaurantTicketRepository,
    private readonly sales: SaleWriter,
  ) {}

  public async execute(input: CloseTicketInput): Promise<CloseTicketResult> {
    const ticket = await loadTicket(this.tickets, input.companyId, input.ticketId);
    const problem = closeProblem(ticket);
    if (problem) throw new TicketRefusedError('TICKET_NOT_CLOSEABLE', problem);

    const totals = ticketTotals(ticket);
    const payments =
      input.payments.length > 0
        ? input.payments
        : ticket.invoice.payments.map((payment) => ({
            tenderType: payment.tenderType,
            amountPiasters: payment.amountPiasters,
          }));
    if (payments.length === 0) {
      throw new TicketRefusedError(
        'TICKET_NOT_PAID',
        `The ticket is ${totals.grandTotalPiasters} piasters and no tender was given`,
      );
    }

    const { order } = await this.sales.execute({
      companyId: input.companyId,
      branchId: ticket.invoice.branchId,
      cashierId: ticket.invoice.cashierId,
      warehouseId: input.warehouseId,
      clientTxnId: input.clientTxnId,
      customerId: input.customerId ?? ticket.invoice.customerId ?? null,
      customerName: input.customerName ?? ticket.invoice.customerName ?? null,
      shiftSessionId: ticket.invoice.shiftSessionId,
      invoiceKind: input.invoiceKind,
      buyer: input.buyer ?? null,
      market: input.market,
      sellerTaxNumber: input.sellerTaxNumber ?? null,
      table: {
        id: ticket.invoice.tableId ?? '',
        name: ticket.invoice.tableName ?? '',
      },
      lines: saleLinesOf(ticket).map((line) => ({
        productId: line.productId,
        productVariantId: line.productVariantId,
        quantity: line.quantity,
        unitPricePiasters: line.unitPricePiasters,
        discountAmountPiasters: line.discountAmountPiasters,
        // The dish, not the pack: nothing leaves a shelf when a table is billed.
        movesStock: false,
        costSnapshotPiasters: 0,
      })),
      payments,
    });

    const closed = closeTicket(ticket, {
      orderId: order.id,
      invoiceNumber: order.invoiceNumber ?? null,
      closedByUserId: input.closedByUserId,
    });
    await this.tickets.save(closed);
    return { ticket: closed, order };
  }
}

/** One ticket, read back for the floor screen or the bill. */
export class TicketQuery {
  public constructor(private readonly tickets: RestaurantTicketRepository) {}

  public async execute(input: { companyId: string; ticketId: string }): Promise<RestaurantTicket> {
    return loadTicket(this.tickets, input.companyId, input.ticketId);
  }
}

export type { TicketSummary, TicketStatus };
export { summarizeTicket };
