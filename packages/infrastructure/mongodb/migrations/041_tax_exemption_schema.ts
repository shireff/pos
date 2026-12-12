import { Db } from 'mongodb';

/**
 * Tax exemption: the setting, the platform grant, and the per-product record.
 *
 * Three additions, each needed before the feature can write anything real:
 *
 * 1. `settings` — one collection for the three layers the settings resolver
 *    reads: a platform grant per tenant, the tenant's own value, and a branch
 *    override. Keyed by (scope, scope_id, key) so one tenant cannot shadow
 *    another's value, and so the platform grant for a feature lives beside the
 *    setting it gates instead of in a second table that has to be kept in step.
 *
 * 2. `products.tax_exemption` — the product validator has
 *    `additionalProperties: false`, so a field not declared here is rejected by
 *    the server and the exemption would silently fail to save. The exemption is
 *    one object rather than loose columns so it cannot be stored half-set.
 *
 * 3. `order_lines.tax_treatment` and `tax_exemption_code` — the treatment a
 *    sale actually recorded. Without it a reprint or a return would have to
 *    re-derive the treatment from today's product record, which is exactly the
 *    rewrite of an issued invoice this feature must never do.
 *
 * Additive only: every property is optional, so documents written before this
 * migration remain valid and read back as "not exempt" and "no treatment".
 */
type Schema = Record<string, unknown>;

const SETTINGS_SCHEMA: Schema = {
  bsonType: 'object',
  required: ['_id', 'scope', 'scope_id', 'key', 'value', 'updated_at'],
  properties: {
    _id: { bsonType: 'string' },
    // platform: scope_id is the company the platform is allowing the feature to.
    // company / branch: scope_id is that company or branch.
    scope: { bsonType: 'string', enum: ['platform', 'company', 'branch'] },
    scope_id: { bsonType: 'string', minLength: 1 },
    key: { bsonType: 'string', minLength: 1 },
    value: { bsonType: ['bool', 'string', 'int', 'double'] },
    updated_by_user_id: { bsonType: 'string' },
    updated_by_platform_admin_id: { bsonType: 'string' },
    updated_at: { bsonType: 'date' },
    sync_version: { bsonType: 'int' },
    hlc_timestamp: { bsonType: 'string' },
  },
  additionalProperties: false,
};

const TAX_EXEMPTION_SCHEMA: Schema = {
  bsonType: 'object',
  required: ['market', 'entry_code', 'treatment', 'effective_from', 'set_by_user_id', 'set_at'],
  properties: {
    market: { bsonType: 'string', enum: ['EG', 'SA'] },
    entry_code: { bsonType: 'string', minLength: 1 },
    treatment: { bsonType: 'string', enum: ['exempt', 'zero_rated'] },
    // When the exemption starts applying to new sales. Never a rewrite trigger.
    effective_from: { bsonType: 'date' },
    set_by_user_id: { bsonType: 'string', minLength: 1 },
    set_at: { bsonType: 'date' },
  },
  additionalProperties: false,
};

const ORDER_LINE_ADDITIONS: Schema = {
  // 'standard' is written explicitly by new sales so a report does not have to
  // guess what a missing value meant.
  tax_treatment: { bsonType: 'string', enum: ['standard', 'exempt', 'zero_rated'] },
  tax_exemption_code: { bsonType: 'string' },
};

async function widen(
  db: Db,
  collection: string,
  extraProperties: Schema,
  requiredUnchanged = true,
): Promise<void> {
  const existing = await db.listCollections({ name: collection }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, unknown>;
  const missing = Object.keys(extraProperties).filter((key) => !(key in properties));
  if (missing.length === 0) return;

  const additions: Schema = {};
  for (const key of missing) additions[key] = extraProperties[key];

  await db.command({
    collMod: collection,
    validator: {
      $jsonSchema: {
        ...validator,
        ...(requiredUnchanged ? {} : {}),
        properties: { ...properties, ...additions },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
}

export const up = async (db: Db): Promise<void> => {
  const settings = await db.listCollections({ name: 'settings' }).toArray();
  if (settings.length === 0) {
    await db.createCollection('settings', {
      validator: { $jsonSchema: SETTINGS_SCHEMA },
      validationLevel: 'strict',
      validationAction: 'error',
    });
  }
  await db
    .collection('settings')
    .createIndex({ scope: 1, scope_id: 1, key: 1 }, { unique: true });
  await db.collection('settings').createIndex({ key: 1, scope_id: 1 });

  await widen(db, 'products', { tax_exemption: TAX_EXEMPTION_SCHEMA });
  await widen(db, 'order_lines', ORDER_LINE_ADDITIONS);

  // Finding the exempt products of a tenant is the query the picker's summary
  // and the tax report both run.
  await db
    .collection('products')
    .createIndex({ company_id: 1, 'tax_exemption.entry_code': 1 }, { sparse: true });
};

export const down = async (db: Db): Promise<void> => {
  // Dropping the settings collection would lose the platform grants; dropping
  // the product field would lose which products the shop marked exempt. Neither
  // is recoverable from anywhere else, so rollback is deliberately a no-op.
  void db;
};
