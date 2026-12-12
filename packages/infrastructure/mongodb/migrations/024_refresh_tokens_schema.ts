import { Db } from 'mongodb';

/**
 * Phase 20 — the refresh token store.
 *
 * Sessions had no server-side record at all: login minted a refresh token and
 * stored nothing, so nothing could be revoked and a revoked device could keep
 * refreshing. This collection is that record, keyed by the SHA-256 of the token
 * (the token itself is never stored) and carrying the device the session was
 * opened on, which is what the refresh path checks before extending it.
 */
const COLLECTION = 'refresh_tokens';

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();

  if (existing.length === 0) {
    await db.createCollection(COLLECTION, {
      validator: {
        $jsonSchema: {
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
            branch_roles: { bsonType: 'array', items: { bsonType: 'string' } },
            // Nullable on purpose: a session with no device (a server-side
            // integration, or a token issued before this collection existed)
            // still refreshes, and it is still revocable by hash.
            device_id: { bsonType: ['string', 'null'] },
            issued_at: { bsonType: 'date' },
            revoked_at: { bsonType: ['date', 'null'] },
          },
          additionalProperties: false,
        },
      },
    });
  }

  // One row per token, and the hash is how it is looked up on every refresh.
  await db
    .collection(COLLECTION)
    .createIndex({ token_hash: 1 }, { unique: true, name: 'refresh_tokens_hash_unique' });

  // Revoking a device ends every session opened on it, which is this lookup.
  await db.collection(COLLECTION).createIndex(
    { device_id: 1, revoked_at: 1 },
    { name: 'refresh_tokens_device_live' },
  );

  // Housekeeping: expired sessions are deleted by issued_at.
  await db.collection(COLLECTION).createIndex(
    { issued_at: 1 },
    { name: 'refresh_tokens_issued_at' },
  );
};

export const down = async (db: Db): Promise<void> => {
  // Dropping the collection would delete live sessions, and every client holding
  // a refresh token would be signed out by a rollback. Left in place on purpose.
  void db;
};
