import { Db } from 'mongodb';

/**
 * Settings, and the record of every price or quantity override.
 *
 * `setting_values` holds one row per (setting, layer, company, branch). The
 * three layers — platform, company, branch — live in one collection on purpose:
 * a setting is one fact with one precedence order, not a boolean on `companies`
 * here and a branch column there. `branch_id` is null for the platform and
 * company layers.
 *
 * There is no `locked` column. For a gated setting the platform row is the
 * grant itself (`value: true` allows the feature for that tenant), which is
 * what the resolver in `@packages/domain-settings` reads; a second flag would
 * be a second answer to the same question.
 *
 * `sale_override_records` is append-only: it is what makes the cashier override
 * option safe to switch on, and it is the first thing consulted when a day's
 * takings do not match. Nothing updates or deletes a row; the repository
 * refuses both.
 */
type Schema = Record<string, unknown>;

const SETTING_VALUES_SCHEMA: Schema = {
  bsonType: 'object',
  required: ['_id', 'key', 'scope', 'company_id', 'value', 'updated_at', 'updated_by'],
  properties: {
    _id: { bsonType: 'string' },
    key: { bsonType: 'string', minLength: 1 },
    scope: { bsonType: 'string', enum: ['platform', 'company', 'branch'] },
    company_id: { bsonType: 'string' },
    branch_id: { bsonType: ['string', 'null'] },
    value: { bsonType: ['bool', 'string', 'number'] },
    updated_at: { bsonType: 'date' },
    updated_by: { bsonType: 'string' },
  },
  additionalProperties: false,
};

const SALE_OVERRIDE_RECORDS_SCHEMA: Schema = {
  bsonType: 'object',
  required: [
    '_id',
    'company_id',
    'cashier_user_id',
    'kind',
    'original_value',
    'new_value',
    'occurred_at',
  ],
  properties: {
    _id: { bsonType: 'string' },
    company_id: { bsonType: 'string' },
    branch_id: { bsonType: ['string', 'null'] },
    order_id: { bsonType: ['string', 'null'] },
    line_id: { bsonType: ['string', 'null'] },
    cashier_user_id: { bsonType: 'string' },
    kind: { bsonType: 'string', enum: ['price', 'quantity'] },
    original_value: { bsonType: 'number' },
    new_value: { bsonType: 'number' },
    reason: { bsonType: ['string', 'null'] },
    device_id: { bsonType: ['string', 'null'] },
    occurred_at: { bsonType: 'date' },
  },
  additionalProperties: false,
};

const COLLECTIONS: Array<{ name: string; schema: Schema; indexes?: Array<{ key: Record<string, number> }> }> = [
  {
    name: 'setting_values',
    schema: SETTING_VALUES_SCHEMA,
    indexes: [{ key: { company_id: 1, key: 1, scope: 1, branch_id: 1 } }],
  },
  {
    name: 'sale_override_records',
    schema: SALE_OVERRIDE_RECORDS_SCHEMA,
    indexes: [{ key: { company_id: 1, occurred_at: -1 } }, { key: { cashier_user_id: 1, occurred_at: -1 } }],
  },
];

export const up = async (db: Db): Promise<void> => {
  for (const { name, schema, indexes } of COLLECTIONS) {
    const existing = await db.listCollections({ name }).toArray();
    if (existing.length === 0) {
      await db.createCollection(name, {
        validator: { $jsonSchema: schema },
        validationLevel: 'moderate',
        validationAction: 'error',
      });
    } else {
      await db.command({
        collMod: name,
        validator: { $jsonSchema: schema },
        validationLevel: 'moderate',
        validationAction: 'error',
      });
    }
    for (const index of indexes ?? []) {
      try {
        await db.collection(name).createIndex(index.key);
      } catch {
        /* an existing equivalent index is fine */
      }
    }
  }
};

export const down = async (db: Db): Promise<void> => {
  for (const { name } of COLLECTIONS) {
    try {
      await db.command({ collMod: name, validator: {}, validationLevel: 'off' });
    } catch {
      /* collection may not exist */
    }
  }
};
