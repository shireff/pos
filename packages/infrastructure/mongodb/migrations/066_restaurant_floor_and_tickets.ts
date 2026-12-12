import { Db } from 'mongodb';

/**
 * A restaurant's floor and its tickets.
 *
 * Two collections, because they are two different things with two different
 * lifetimes: a table is furniture the owner sets up once, and a ticket is a bill
 * that exists for an hour and then becomes a sale. Keeping the ticket out of the
 * order collection is deliberate — an open ticket is not a sale, and a document
 * that sits in the orders collection is a document something will eventually
 * count as one.
 *
 * The ticket carries its lines and payments inside it, unlike an order, which
 * splits them into their own collections. That is not an oversight: a ticket is
 * edited as a whole by one waiter at a time, it is worth nothing until it closes,
 * and nothing else in the system reads it. At the close the lines are written to
 * the sale in the sale's own shape, and the ticket becomes a pointer to that
 * sale — the bill and the sale are one sale, not two records of one.
 */
const TABLES = 'restaurant_tables';
const TICKETS = 'restaurant_tickets';

const TENDER_TYPES = [
  'cash',
  'card',
  'vodafone_cash',
  'orange_cash',
  'etisalat_cash',
  'we_pay',
  'instapay',
  'bank_transfer',
  'customer_credit',
  'store_credit',
];

export const up = async (db: Db): Promise<void> => {
  const tables = await db.listCollections({ name: TABLES }).toArray();
  if (tables.length === 0) {
    await db.createCollection(TABLES, {
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          required: ['_id', 'company_id', 'branch_id', 'name', 'seats', 'is_active'],
          properties: {
            _id: { bsonType: 'string' },
            company_id: { bsonType: 'string', minLength: 1 },
            branch_id: { bsonType: 'string', minLength: 1 },
            // What the floor staff call it, and the only thing they type.
            name: { bsonType: 'string', minLength: 1 },
            seats: { bsonType: 'int', minimum: 1 },
            zone: { bsonType: ['string', 'null'] },
            is_active: { bsonType: 'bool' },
            created_at: { bsonType: 'date' },
            updated_at: { bsonType: 'date' },
          },
        },
      },
    });
  }

  // Two tables with one name on one branch is a floor where nobody knows which
  // bill is which, so the name is unique where it matters.
  await db
    .collection(TABLES)
    .createIndex({ company_id: 1, branch_id: 1, name: 1 }, { unique: true });

  const tickets = await db.listCollections({ name: TICKETS }).toArray();
  if (tickets.length === 0) {
    await db.createCollection(TICKETS, {
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          required: [
            '_id',
            'company_id',
            'branch_id',
            'table_id',
            'table_name',
            'cashier_id',
            'status',
            'opened_at',
            'lines',
            'payments',
          ],
          properties: {
            _id: { bsonType: 'string' },
            company_id: { bsonType: 'string', minLength: 1 },
            branch_id: { bsonType: 'string', minLength: 1 },
            table_id: { bsonType: 'string', minLength: 1 },
            // The table's name as it was when the guests sat down: a table renamed
            // next month must not rewrite a bill issued tonight.
            table_name: { bsonType: 'string', minLength: 1 },
            cashier_id: { bsonType: 'string', minLength: 1 },
            shift_session_id: { bsonType: 'string' },
            guests: { bsonType: ['int', 'null'] },
            customer_id: { bsonType: ['string', 'null'] },
            customer_name: { bsonType: ['string', 'null'] },
            status: { bsonType: 'string', enum: ['open', 'closed'] },
            // The sale this ticket became, written once and never changed.
            order_id: { bsonType: ['string', 'null'] },
            invoice_number: { bsonType: ['string', 'null'] },
            opened_at: { bsonType: 'date' },
            closed_at: { bsonType: ['date', 'null'] },
            closed_by_user_id: { bsonType: ['string', 'null'] },
            updated_at: { bsonType: 'date' },
            lines: {
              bsonType: 'array',
              items: {
                bsonType: 'object',
                required: [
                  'key',
                  'product_id',
                  'product_variant_id',
                  'name',
                  'unit_price_piasters',
                  'quantity',
                  'discount_piasters',
                ],
                properties: {
                  key: { bsonType: 'string', minLength: 1 },
                  product_id: { bsonType: 'string', minLength: 1 },
                  product_variant_id: { bsonType: 'string', minLength: 1 },
                  name: { bsonType: 'string' },
                  unit_price_piasters: { bsonType: 'int', minimum: 0 },
                  quantity: { bsonType: 'int', minimum: 1 },
                  discount_piasters: { bsonType: 'int', minimum: 0 },
                  kitchen_state: { bsonType: 'string', enum: ['new', 'ready'] },
                  // A voided line keeps its reason and who gave it: a bill that
                  // silently loses a line is the owner's first question.
                  voided_at: { bsonType: 'date' },
                  void_reason: { bsonType: 'string' },
                  voided_by_user_id: { bsonType: 'string' },
                },
              },
            },
            payments: {
              bsonType: 'array',
              items: {
                bsonType: 'object',
                required: ['tender_type', 'amount_piasters'],
                properties: {
                  tender_type: { bsonType: 'string', enum: TENDER_TYPES },
                  amount_piasters: { bsonType: 'int', minimum: 0 },
                },
              },
            },
          },
        },
      },
    });
  }

  // The floor asks for the open tickets of a branch; the one-ticket-per-table
  // rule asks whether a table has one.
  await db.collection(TICKETS).createIndex({ company_id: 1, branch_id: 1, status: 1 });
  await db.collection(TICKETS).createIndex({ company_id: 1, table_id: 1, status: 1 });
};

/**
 * Puts the database back the way it was.
 *
 * A ticket that has closed names a sale, and the sale is untouched by this: the
 * orders, the ledger and the stock stay exactly as the sale left them. Only the
 * restaurant's own two collections go.
 */
export const down = async (db: Db): Promise<void> => {
  await db.collection(TICKETS).drop().catch(() => undefined);
  await db.collection(TABLES).drop().catch(() => undefined);
};
