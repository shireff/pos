import { Db } from 'mongodb';

/**
 * Shift-scoped reporting: the shift summary read model.
 *
 * One row per shift, keyed by company, branch, shift session and cashier. It is
 * written by the projection worker as tenders land (OrderCompleted, and
 * ReturnApproved for refunds paid back out of the drawer) and settled when the
 * shift closes, which is where the float and the counted cash are recorded.
 *
 * The row holds running totals rather than a list of orders: the reports layer
 * reads a shift's figures from here instead of re-summing the POS shift flow, and
 * both the shift report and the daily report fold orders through the same
 * functions in `packages/application/reports/src/rollups`.
 *
 * Unique on the four key fields: a shift has exactly one row, and a retried
 * projection write updates it instead of creating a second one.
 */
const SHIFT_SUMMARY_ROLLUP_SCHEMA: Record<string, unknown> = {
  bsonType: 'object',
  required: ['_id', 'company_id', 'branch_id', 'shift_session_id', 'cashier_id', 'status'],
  properties: {
    _id: { bsonType: 'string' },
    company_id: { bsonType: 'string', minLength: 1 },
    branch_id: { bsonType: 'string', minLength: 1 },
    shift_session_id: { bsonType: 'string', minLength: 1 },
    cashier_id: { bsonType: 'string', minLength: 1 },
    status: { bsonType: 'string', enum: ['open', 'closed'] },
    opened_at: { bsonType: 'date' },
    closed_at: { bsonType: ['date', 'null'] },
    opening_cash_piasters: { bsonType: 'int', minimum: 0 },
    closing_cash_piasters: { bsonType: ['int', 'null'] },
    order_count: { bsonType: 'int', minimum: 0 },
    gross_revenue_piasters: { bsonType: 'int' },
    tax_amount_piasters: { bsonType: 'int' },
    discount_amount_piasters: { bsonType: 'int' },
    tender_lines: {
      bsonType: 'array',
      items: {
        bsonType: 'object',
        required: ['tender_type', 'count', 'amount_piasters'],
        properties: {
          tender_type: { bsonType: 'string', minLength: 1 },
          count: { bsonType: 'int', minimum: 0 },
          amount_piasters: { bsonType: 'int' },
        },
        additionalProperties: false,
      },
    },
    returns_count: { bsonType: 'int', minimum: 0 },
    returns_total_piasters: { bsonType: 'int', minimum: 0 },
    created_at: { bsonType: 'date' },
    updated_at: { bsonType: 'date' },
  },
  additionalProperties: false,
};

export const up = async (db: Db): Promise<void> => {
  const name = 'shift_summary_rollup';
  const existing = await db.listCollections({ name }).toArray();
  if (existing.length === 0) {
    await db.createCollection(name, {
      validator: { $jsonSchema: SHIFT_SUMMARY_ROLLUP_SCHEMA },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  } else {
    try {
      await db.command({
        collMod: name,
        validator: { $jsonSchema: SHIFT_SUMMARY_ROLLUP_SCHEMA },
        validationLevel: 'moderate',
        validationAction: 'error',
      });
    } catch {
      // collection already aligned
    }
  }

  const collection = db.collection(name);
  try {
    await collection.createIndex(
      { company_id: 1, branch_id: 1, shift_session_id: 1, cashier_id: 1 },
      { unique: true },
    );
  } catch {
    // index may already exist
  }
  try {
    // Listing a cashier's shifts, which is how "shift 3" is numbered.
    await collection.createIndex({ company_id: 1, branch_id: 1, cashier_id: 1, opened_at: 1 });
  } catch {
    // index may already exist
  }
};

export const down = async (db: Db): Promise<void> => {
  const name = 'shift_summary_rollup';
  const existing = await db.listCollections({ name }).toArray();
  if (existing.length === 0) return;
  try {
    await db.command({ collMod: name, validator: {}, validationLevel: 'off' });
  } catch {
    // ignore
  }
  await db.dropCollection(name).catch(() => undefined);
};
