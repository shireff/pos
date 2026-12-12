import {
  TableRefusedError,
  reconstituteOpenInvoice,
  type DiningTable,
  type KitchenState,
  type OpenInvoice,
  type RestaurantTicket,
  type TicketStatus,
} from '@packages/domain-sales';
import { getMongoDb } from '../src/mongo-connection';
import { definedFields } from '../src/defined-fields';
import type { DiningTableRepository, RestaurantTicketRepository } from '@packages/application-sales';

/**
 * The restaurant's floor and its tickets, in Mongo.
 *
 * Two mappings worth knowing about:
 *
 * - A table's absent zone is left out rather than written as null, the same rule
 *   the shift and purchase-order repositories learned the hard way: a validator
 *   that types a field refuses a null in it, and the whole document is refused
 *   with a message that names nothing.
 * - A ticket is read back through the domain's own `reconstituteOpenInvoice`,
 *   not through a second hand-written mapping. There is one reader of a stored
 *   bill, so a field the domain stops trusting cannot survive in one path and
 *   not the other.
 */
export class MongoDiningTableRepository implements DiningTableRepository {
  public async findById(id: string, companyId: string): Promise<DiningTable | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('restaurant_tables').findOne({ _id: id, company_id: companyId });
    return doc ? readTable(doc) : null;
  }

  public async findByBranch(companyId: string, branchId: string): Promise<DiningTable[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('restaurant_tables')
      .find({ company_id: companyId, branch_id: branchId })
      .sort({ created_at: 1 })
      .toArray();
    return docs.map(readTable);
  }

  public async save(table: DiningTable): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    await db.collection<any>('restaurant_tables').updateOne(
      { _id: table.id },
      {
        $set: definedFields({
          company_id: table.companyId,
          branch_id: table.branchId,
          name: table.name,
          seats: table.seats,
          zone: table.zone,
          is_active: table.isActive,
          updated_at: now,
        }),
        $setOnInsert: { created_at: new Date(table.createdAt) },
      },
      { upsert: true },
    );
  }
}

function readTable(doc: any): DiningTable {
  return {
    id: String(doc._id),
    companyId: doc.company_id,
    branchId: doc.branch_id,
    name: doc.name,
    seats: doc.seats,
    zone: doc.zone ?? null,
    isActive: doc.is_active !== false,
    createdAt: doc.created_at?.toISOString?.() ?? new Date(0).toISOString(),
    updatedAt: doc.updated_at?.toISOString?.() ?? new Date(0).toISOString(),
  };
}

export class MongoRestaurantTicketRepository implements RestaurantTicketRepository {
  public async findById(id: string, companyId: string): Promise<RestaurantTicket | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('restaurant_tickets').findOne({ _id: id, company_id: companyId });
    return doc ? readTicket(doc) : null;
  }

  public async findOpenByTable(companyId: string, tableId: string): Promise<RestaurantTicket | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<any>('restaurant_tickets')
      .findOne({ company_id: companyId, table_id: tableId, status: 'open' });
    return doc ? readTicket(doc) : null;
  }

  public async findOpenByBranch(companyId: string, branchId: string): Promise<RestaurantTicket[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('restaurant_tickets')
      .find({ company_id: companyId, branch_id: branchId, status: 'open' })
      .sort({ opened_at: 1 })
      .toArray();
    return docs.map(readTicket);
  }

  public async save(ticket: RestaurantTicket): Promise<void> {
    const db = await getMongoDb();
    const invoice = ticket.invoice;
    const now = new Date();
    try {
      await this.write(db, ticket, now);
    } catch (error) {
      // The unique index on a table's open ticket is the rule under a race: two
      // waiters can both read a free table and both write. The second write is
      // refused here and comes back as the same refusal the use case gives, so
      // the screen says one thing whichever path caught it.
      if ((error as { code?: number }).code === 11000) {
        throw new TableRefusedError(
          'TABLE_HAS_OPEN_TICKET',
          `Table ${invoice.tableName ?? invoice.tableId ?? ''} already has an open ticket`,
        );
      }
      throw error;
    }
  }

  private async write(db: Awaited<ReturnType<typeof getMongoDb>>, ticket: RestaurantTicket, now: Date): Promise<void> {
    const invoice = ticket.invoice;
    await db.collection<any>('restaurant_tickets').updateOne(
      { _id: invoice.id },
      {
        $set: definedFields({
          company_id: invoice.companyId,
          branch_id: invoice.branchId,
          table_id: invoice.tableId,
          table_name: invoice.tableName,
          cashier_id: invoice.cashierId,
          shift_session_id: invoice.shiftSessionId,
          guests: invoice.guests,
          customer_id: invoice.customerId,
          customer_name: invoice.customerName,
          status: ticket.status,
          order_id: ticket.orderId,
          invoice_number: ticket.invoiceNumber,
          closed_at: ticket.closedAt ? new Date(ticket.closedAt) : null,
          closed_by_user_id: ticket.closedByUserId,
          updated_at: now,
          lines: invoice.lines.map((line) => ({
            key: line.key,
            product_id: line.productId,
            product_variant_id: line.productVariantId,
            name: line.name,
            unit_price_piasters: line.unitPricePiasters,
            quantity: line.quantity,
            discount_piasters: line.discountPiasters,
            ...(line.kitchenState ? { kitchen_state: line.kitchenState } : {}),
            ...(line.voidedAt ? { voided_at: new Date(line.voidedAt) } : {}),
            ...(line.voidReason ? { void_reason: line.voidReason } : {}),
            ...(line.voidedByUserId ? { voided_by_user_id: line.voidedByUserId } : {}),
          })),
          payments: invoice.payments.map((payment) => ({
            tender_type: payment.tenderType,
            amount_piasters: payment.amountPiasters,
          })),
        }),
        $setOnInsert: { opened_at: new Date(ticket.openedAt) },
      },
      { upsert: true },
    );
  }
}

function iso(value: unknown): string | undefined {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.length > 0) return value;
  return undefined;
}

function readTicket(doc: any): RestaurantTicket {
  const invoice = reconstituteOpenInvoice({
    id: String(doc._id),
    companyId: doc.company_id ?? null,
    branchId: doc.branch_id,
    cashierId: doc.cashier_id,
    shiftSessionId: doc.shift_session_id ?? null,
    customerId: doc.customer_id ?? null,
    customerName: doc.customer_name ?? null,
    tableId: doc.table_id ?? null,
    tableName: doc.table_name ?? null,
    guests: doc.guests ?? null,
    startedAt: iso(doc.opened_at) ?? new Date(0).toISOString(),
    updatedAt: iso(doc.updated_at) ?? iso(doc.opened_at) ?? new Date(0).toISOString(),
    lines: (doc.lines ?? []).map((line: any) => ({
      key: line.key,
      productId: line.product_id,
      productVariantId: line.product_variant_id,
      name: line.name,
      unitPricePiasters: line.unit_price_piasters,
      quantity: line.quantity,
      discountPiasters: line.discount_piasters,
      ...(line.kitchen_state ? { kitchenState: line.kitchen_state as KitchenState } : {}),
      ...(line.voided_at ? { voidedAt: iso(line.voided_at) } : {}),
      ...(line.void_reason ? { voidReason: line.void_reason } : {}),
      ...(line.voided_by_user_id ? { voidedByUserId: line.voided_by_user_id } : {}),
    })),
    payments: (doc.payments ?? []).map((payment: any) => ({
      tenderType: payment.tender_type,
      amountPiasters: payment.amount_piasters,
    })),
  });
  if (!invoice) {
    // A ticket that cannot be read back is not "no ticket": saying so would let
    // the floor open a second bill for the same table. It is a fault, and it is
    // named by its id so it can be looked at.
    throw new Error(`Ticket ${String(doc._id)} could not be read back from storage`);
  }
  return {
    invoice: invoice as OpenInvoice,
    status: (doc.status ?? 'open') as TicketStatus,
    orderId: doc.order_id ?? null,
    invoiceNumber: doc.invoice_number ?? null,
    openedAt: iso(doc.opened_at) ?? invoice.startedAt,
    closedAt: iso(doc.closed_at) ?? null,
    closedByUserId: doc.closed_by_user_id ?? null,
  };
}
