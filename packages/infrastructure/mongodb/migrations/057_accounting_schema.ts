import { Db } from 'mongodb';

type Schema = Record<string, unknown>;
type IndexDefinition = { key: Record<string, number>; options?: Record<string, unknown> };

/**
 * The books: chart of accounts, journal, vouchers, spending categories, counters.
 *
 * `accounts` is the chart as a tree of codes; `journal_entries` is the book itself
 * and is append-only; `vouchers` is the paper, pointing at the entry it produced;
 * `expense_categories` is the owner's own list of what they spend on;
 * `accounting_counters` hands out entry and voucher numbers.
 *
 * Amounts are integer piasters. The validator accepts int, long and double because
 * the driver decides how a JS number is stored, and refuses a fraction, because a
 * fractional piaster is a bug that would only surface as a trial balance off by one.
 */
const PIASTERS = { bsonType: ['int', 'long', 'double'], multipleOf: 1 } as const;

const COLLECTIONS: Array<{ name: string; schema: Schema; indexes?: IndexDefinition[] }> = [
  {
    name: 'accounts',
    schema: {
      bsonType: 'object',
      required: ['_id', 'company_id', 'code', 'name', 'type', 'is_system', 'is_active'],
      properties: {
        _id: { bsonType: 'string' },
        company_id: { bsonType: 'string', minLength: 1 },
        code: { bsonType: 'string', minLength: 1 },
        name: { bsonType: 'string', minLength: 1 },
        name_en: { bsonType: ['string', 'null'] },
        type: { bsonType: 'string', enum: ['asset', 'liability', 'equity', 'revenue', 'expense'] },
        parent_id: { bsonType: ['string', 'null'] },
        role: { bsonType: ['string', 'null'] },
        branch_id: { bsonType: ['string', 'null'] },
        is_system: { bsonType: 'bool' },
        is_active: { bsonType: 'bool' },
        created_at: { bsonType: 'date' },
        updated_at: { bsonType: 'date' },
      },
    },
    indexes: [
      { key: { company_id: 1, code: 1 }, options: { unique: true, name: 'accounts_company_code' } },
      { key: { company_id: 1, role: 1, branch_id: 1 }, options: { name: 'accounts_company_role' } },
    ],
  },
];

COLLECTIONS.push({
  name: 'journal_entries',
  schema: {
    bsonType: 'object',
    required: [
      '_id',
      'company_id',
      'entry_number',
      'occurred_at',
      'memo',
      'source_type',
      'source_id',
      'lines',
      'total_debits_piasters',
      'total_credits_piasters',
    ],
    properties: {
      _id: { bsonType: 'string' },
      company_id: { bsonType: 'string', minLength: 1 },
      branch_id: { bsonType: ['string', 'null'] },
      entry_number: { bsonType: 'string', minLength: 1 },
      occurred_at: { bsonType: 'date' },
      posted_at: { bsonType: 'date' },
      memo: { bsonType: 'string', minLength: 1 },
      source_type: {
        bsonType: 'string',
        enum: ['sale', 'sale_reversal', 'receipt_voucher', 'payment_voucher', 'manual'],
      },
      source_id: { bsonType: 'string', minLength: 1 },
      source_reference: { bsonType: ['string', 'null'] },
      lines: {
        bsonType: 'array',
        minItems: 2,
        items: {
          bsonType: 'object',
          required: ['account_id', 'account_code', 'debit_piasters', 'credit_piasters'],
          properties: {
            account_id: { bsonType: 'string' },
            account_code: { bsonType: 'string' },
            account_name: { bsonType: ['string', 'null'] },
            debit_piasters: PIASTERS,
            credit_piasters: PIASTERS,
            description: { bsonType: ['string', 'null'] },
          },
        },
      },
      total_debits_piasters: PIASTERS,
      total_credits_piasters: PIASTERS,
      reverses_entry_id: { bsonType: ['string', 'null'] },
      reversed_by_entry_id: { bsonType: ['string', 'null'] },
      created_by_user_id: { bsonType: ['string', 'null'] },
      created_at: { bsonType: 'date' },
    },
  },
  indexes: [
    { key: { company_id: 1, occurred_at: 1 }, options: { name: 'journal_entries_company_date' } },
    {
      key: { company_id: 1, source_type: 1, source_id: 1 },
      options: { unique: true, name: 'journal_entries_source' },
    },
    { key: { company_id: 1, 'lines.account_id': 1 }, options: { name: 'journal_entries_account' } },
  ],
});

COLLECTIONS.push({
  name: 'vouchers',
  schema: {
    bsonType: 'object',
    required: [
      '_id',
      'company_id',
      'branch_id',
      'kind',
      'series_number',
      'occurred_at',
      'party_name',
      'amount_piasters',
      'cash_account_id',
      'contra_account_id',
      'status',
      'created_by_user_id',
      'approved_by_user_id',
      'journal_entry_id',
    ],
    properties: {
      _id: { bsonType: 'string' },
      company_id: { bsonType: 'string', minLength: 1 },
      branch_id: { bsonType: 'string', minLength: 1 },
      kind: { bsonType: 'string', enum: ['receipt', 'payment'] },
      series_number: { bsonType: 'string', minLength: 1 },
      series_value: { bsonType: 'int', minimum: 1 },
      occurred_at: { bsonType: 'date' },
      party_name: { bsonType: 'string', minLength: 1 },
      amount_piasters: PIASTERS,
      cash_account_id: { bsonType: 'string' },
      contra_account_id: { bsonType: 'string' },
      expense_category_id: { bsonType: ['string', 'null'] },
      description: { bsonType: 'string' },
      status: { bsonType: 'string', enum: ['posted', 'reversed'] },
      created_by_user_id: { bsonType: 'string', minLength: 1 },
      approved_by_user_id: { bsonType: 'string', minLength: 1 },
      journal_entry_id: { bsonType: 'string' },
      reverses_voucher_id: { bsonType: ['string', 'null'] },
      reversal_reason: { bsonType: ['string', 'null'] },
      reversed_by_voucher_id: { bsonType: ['string', 'null'] },
      created_at: { bsonType: 'date' },
    },
  },
  indexes: [
    {
      key: { company_id: 1, branch_id: 1, kind: 1, series_value: 1 },
      options: { unique: true, name: 'vouchers_series' },
    },
    { key: { company_id: 1, occurred_at: -1 }, options: { name: 'vouchers_company_date' } },
  ],
});

COLLECTIONS.push({
  name: 'expense_categories',
  schema: {
    bsonType: 'object',
    required: ['_id', 'company_id', 'name', 'account_id', 'is_system'],
    properties: {
      _id: { bsonType: 'string' },
      company_id: { bsonType: 'string', minLength: 1 },
      name: { bsonType: 'string', minLength: 1 },
      name_en: { bsonType: ['string', 'null'] },
      account_id: { bsonType: 'string' },
      is_system: { bsonType: 'bool' },
      created_at: { bsonType: 'date' },
    },
  },
  indexes: [
    { key: { company_id: 1, name: 1 }, options: { unique: true, name: 'expense_categories_name' } },
  ],
});

COLLECTIONS.push({
  name: 'accounting_counters',
  schema: {
    bsonType: 'object',
    required: ['_id', 'seq'],
    properties: {
      _id: { bsonType: 'string' },
      seq: { bsonType: 'int', minimum: 0 },
      updated_at: { bsonType: 'date' },
    },
  },
});

export const up = async (db: Db): Promise<void> => {
  for (const { name, schema, indexes } of COLLECTIONS) {
    const existing = await db.listCollections({ name }).toArray();
    if (existing.length === 0) {
      await db.createCollection(name, { validator: { $jsonSchema: schema }, validationLevel: 'strict', validationAction: 'error' });
    } else {
      try {
        await db.command({
          collMod: name,
          validator: { $jsonSchema: schema },
          validationLevel: 'strict',
          validationAction: 'error',
        });
      } catch {
        /* the collection already carries this validator */
      }
    }
    for (const idx of indexes ?? []) {
      try {
        await db.collection(name).createIndex(idx.key, idx.options);
      } catch {
        /* the index already exists */
      }
    }
  }
};

export const down = async (db: Db): Promise<void> => {
  for (const { name } of COLLECTIONS) {
    try {
      await db.command({ collMod: name, validator: {}, validationLevel: 'off' });
    } catch {
      /* nothing to relax */
    }
  }
};
