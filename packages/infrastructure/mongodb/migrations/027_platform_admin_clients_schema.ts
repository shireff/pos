import { Db } from 'mongodb';

/**
 * Phase 21 — the master panel's cross-tenant audit trail.
 *
 * `platform_admin_actions` was declared with only
 * `_id, admin_id, action, reason, metadata_json, created_at`, but the
 * append-only repository writes `target_company_id`, `before_json` and
 * `after_json` as well. Every admin action therefore failed validation against
 * a real database — the audit trail the console is required to keep could not
 * accept a single row. The validator is widened to the columns the repository
 * actually writes; `metadata_json` stays for older rows.
 *
 * The point-of-sale limits are deliberately NOT here. They live on the client's
 * licence (`pointsOfSaleLimit`, `allowMultiplePos`), which is the same value
 * `POST /api/devices/register` enforces, so there is one store for one fact.
 * An earlier revision of this migration declared `companies.pos_limits`; that
 * field is not written by anything and must not be.
 */
type Schema = Record<string, unknown>;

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

const NAME = 'platform_admin_actions';

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: NAME }).toArray();
  if (existing.length === 0) {
    await db.createCollection(NAME, {
      validator: { $jsonSchema: PLATFORM_ADMIN_ACTIONS_SCHEMA },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
    return;
  }
  // 'moderate' validates new writes only, so rows already stored under the
  // narrower schema stay readable.
  await db.command({
    collMod: NAME,
    validator: { $jsonSchema: PLATFORM_ADMIN_ACTIONS_SCHEMA },
    validationLevel: 'moderate',
    validationAction: 'error',
  });
};

export const down = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: NAME }).toArray();
  if (existing.length === 0) return;
  await db.command({
    collMod: NAME,
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['_id', 'admin_id', 'action', 'reason', 'created_at'],
        properties: {
          _id: { bsonType: 'string' },
          admin_id: { bsonType: 'string' },
          action: { bsonType: 'string' },
          reason: { bsonType: 'string', minLength: 1 },
          metadata_json: { bsonType: 'string' },
          created_at: { bsonType: 'date' },
        },
        additionalProperties: false,
      },
    },
    validationLevel: 'moderate',
    validationAction: 'error',
  });
};
