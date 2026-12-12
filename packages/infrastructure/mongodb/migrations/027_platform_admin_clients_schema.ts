import { Db } from 'mongodb';

/**
 * Phase 21 — the master panel's client controls.
 *
 * Two changes, both required before the console can write anything real:
 *
 * 1. `companies` gains `pos_limits`. The collection validator has
 *    `additionalProperties: false`, so a field that is not declared here is
 *    rejected by the server — the limit would silently fail to save. The
 *    limits live on the client's own company record on purpose: the tenant side
 *    and the console then read one value, with no second copy to drift and no
 *    synchronisation step between them.
 *
 * 2. `platform_admin_actions` was declared with only
 *    `_id, admin_id, action, reason, metadata_json, created_at`, but the
 *    append-only repository writes `target_company_id`, `before_json` and
 *    `after_json` as well. Every admin action therefore failed validation
 *    against a real database. The validator is widened to the columns the
 *    repository actually writes; `metadata_json` stays for older rows.
 */
type Schema = Record<string, unknown>;

const POS_LIMITS_SCHEMA: Schema = {
  bsonType: 'object',
  required: ['allowed_pos_terminals', 'allow_multiple_pos'],
  properties: {
    allowed_pos_terminals: { bsonType: 'int', minimum: 0 },
    allow_multiple_pos: { bsonType: 'bool' },
    updated_at: { bsonType: 'date' },
    updated_by_platform_admin_id: { bsonType: 'string' },
  },
  additionalProperties: false,
};

const COMPANIES_SCHEMA: Schema = {
  bsonType: 'object',
  required: ['_id', 'name', 'default_currency', 'default_language', 'timezone'],
  properties: {
    _id: { bsonType: 'string' },
    name: { bsonType: 'string' },
    business_type: { bsonType: 'string' },
    slug: { bsonType: 'string' },
    default_currency: { bsonType: 'string' },
    default_language: { bsonType: 'string', enum: ['ar', 'en'] },
    timezone: { bsonType: 'string' },
    eta_enabled: { bsonType: 'bool' },
    pos_limits: POS_LIMITS_SCHEMA,
    is_deleted: { bsonType: 'bool' },
    sync_version: { bsonType: 'int' },
    created_at: { bsonType: 'date' },
    updated_at: { bsonType: 'date' },
  },
  additionalProperties: false,
};

const PLATFORM_ADMIN_ACTIONS_SCHEMA: Schema = {
  bsonType: 'object',
  required: ['_id', 'admin_id', 'action', 'reason', 'created_at'],
  properties: {
    _id: { bsonType: 'string' },
    admin_id: { bsonType: 'string' },
    target_company_id: { bsonType: 'string' },
    action: { bsonType: 'string' },
    reason: { bsonType: 'string', minLength: 1 },
    before_json: { bsonType: ['string', 'null'] },
    after_json: { bsonType: ['string', 'null'] },
    metadata_json: { bsonType: 'string' },
    created_at: { bsonType: 'date' },
  },
  additionalProperties: false,
};

export const up = async (db: Db): Promise<void> => {
  for (const [name, schema] of [
    ['companies', COMPANIES_SCHEMA],
    ['platform_admin_actions', PLATFORM_ADMIN_ACTIONS_SCHEMA],
  ] as Array<[string, Schema]>) {
    const existing = await db.listCollections({ name }).toArray();
    if (existing.length === 0) {
      await db.createCollection(name, {
        validator: { $jsonSchema: schema },
        validationLevel: 'moderate',
        validationAction: 'error',
      });
      continue;
    }
    // 'moderate' validates new writes only, so rows already stored under the
    // narrower schema stay readable.
    await db.command({
      collMod: name,
      validator: { $jsonSchema: schema },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  }
};

export const down = async (db: Db): Promise<void> => {
  await db.collection('companies').updateMany({}, { $unset: { pos_limits: '' } });
};
