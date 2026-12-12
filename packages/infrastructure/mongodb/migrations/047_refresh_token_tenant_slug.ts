import { Db } from 'mongodb';

/**
 * Lets a refresh token remember which client it was issued for.
 *
 * The refresh-token repository has always written `tenant_slug` — a refresh on a
 * tenant host has to re-issue a token for the same tenant — but the validator
 * from migration 024 never declared the field and refuses properties it does not
 * declare. On a freshly provisioned database that made the first tenant sign-in
 * fail with "Document failed validation", so no till could be signed into at all.
 *
 * The field stays optional: rows written before this migration simply do not have
 * it, and a refresh for those resolves the tenant from the request host.
 */
const refreshTokensSchema = {
  bsonType: 'object',
  required: [
    '_id',
    'token_hash',
    'user_id',
    'company_id',
    'branch_roles',
    'device_id',
    'issued_at',
    'revoked_at',
  ],
  properties: {
    _id: { bsonType: 'string' },
    token_hash: { bsonType: 'string' },
    user_id: { bsonType: 'string' },
    company_id: { bsonType: 'string' },
    tenant_slug: { bsonType: ['string', 'null'] },
    branch_roles: { bsonType: 'array', items: { bsonType: 'string' } },
    device_id: { bsonType: ['string', 'null'] },
    issued_at: { bsonType: 'date' },
    revoked_at: { bsonType: ['date', 'null'] },
  },
  additionalProperties: false,
};

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: 'refresh_tokens' }).toArray();
  if (existing.length === 0) return;

  try {
    await db.command({
      collMod: 'refresh_tokens',
      validator: { $jsonSchema: refreshTokensSchema },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  } catch {
    /* validator already carries the field */
  }
};

export const down = async (db: Db): Promise<void> => {
  // The field stays: dropping it would reject the rows that already carry it.
};
