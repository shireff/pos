import { Db } from 'mongodb';

/**
 * Lets an audit entry say "there was nothing before this".
 *
 * `before_json` and `after_json` hold the snapshots a change is judged by, and
 * most events have only one of them: a login has no before-state, a delete has no
 * after-state. The repository writes JSON null for the missing side, which is what
 * the domain model says, but the validator from 001 declared both fields as
 * strings. Every login therefore failed its audit write with "Document failed
 * validation" - and the sign-in failed with it, because the audit entry is written
 * before the response.
 *
 * Both fields become nullable; a present snapshot is still a string.
 */
const auditEntriesSchema = {
  bsonType: 'object',
  required: ['_id', 'company_id', 'actor_user_id', 'action_code', 'entity_type', 'entity_id', 'occurred_at'],
  properties: {
    _id: { bsonType: 'string' },
    company_id: { bsonType: 'string' },
    actor_user_id: { bsonType: 'string' },
    action_code: { bsonType: 'string' },
    entity_type: { bsonType: 'string' },
    entity_id: { bsonType: 'string' },
    before_json: { bsonType: ['string', 'null'] },
    after_json: { bsonType: ['string', 'null'] },
    occurred_at: { bsonType: 'date' },
    device_id: { bsonType: 'string' },
  },
};

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: 'audit_entries' }).toArray();
  if (existing.length === 0) return;

  try {
    await db.command({
      collMod: 'audit_entries',
      validator: { $jsonSchema: auditEntriesSchema },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  } catch {
    /* validator already carries these fields */
  }
};

export const down = async (db: Db): Promise<void> => {
  // The nullable fields stay: rows already hold null for the side that had no state.
};
