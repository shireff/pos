import { Db } from 'mongodb';

/**
 * Licensing.
 *
 * One `licenses` collection holding the license a company sells under.
 *
 * `license_number` is unique: a number identifies exactly one license.
 *
 * "One active license per company" is enforced by the domain, not by a unique
 * index. A stored `active` record whose `valid_to` has passed is still stored as
 * `active` (expiry is derived, never written by a job), so a partial unique index
 * on `{company_id, status: 'active'}` would refuse the renewal of a license that
 * has legitimately expired. The company/status index below serves the lookup.
 *
 * `status` never stores `expired`: expiry is derived from `valid_to` at read
 * time, so no scheduled job has to run for a license to be expired.
 */
const licensesSchema = {
  bsonType: 'object',
  required: [
    '_id',
    'company_id',
    'license_number',
    'issued_by',
    'issued_at',
    'valid_from',
    'valid_to',
    'status',
    'points_of_sale_limit',
    'allow_multiple_pos',
    'created_at',
    'updated_at',
  ],
  properties: {
    _id: { bsonType: 'string' },
    company_id: { bsonType: 'string' },
    license_number: { bsonType: 'string' },
    issued_by: { bsonType: 'string' },
    issued_at: { bsonType: 'date' },
    valid_from: { bsonType: 'date' },
    valid_to: { bsonType: 'date' },
    status: { bsonType: 'string', enum: ['pending', 'active', 'suspended', 'revoked'] },
    license_name: { bsonType: ['string', 'null'] },
    points_of_sale_limit: { bsonType: 'int', minimum: 1 },
    allow_multiple_pos: { bsonType: 'bool' },
    approved_at: { bsonType: ['date', 'null'] },
    approved_by: { bsonType: ['string', 'null'] },
    notes: { bsonType: ['string', 'null'] },
    created_at: { bsonType: 'date' },
    updated_at: { bsonType: 'date' },
  },
  additionalProperties: false,
};

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: 'licenses' }).toArray();
  if (existing.length === 0) {
    await db.createCollection('licenses', {
      validator: { $jsonSchema: licensesSchema },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  } else {
    try {
      await db.command({
        collMod: 'licenses',
        validator: { $jsonSchema: licensesSchema },
        validationLevel: 'moderate',
        validationAction: 'error',
      });
    } catch {
      /* collection exists with an equivalent validator */
    }
  }

  const licenses = db.collection('licenses');
  try {
    await licenses.createIndex({ license_number: 1 }, { unique: true, name: 'licenses_number_unique' });
  } catch {
    /* already created */
  }
  try {
    await licenses.createIndex({ company_id: 1, status: 1 }, { name: 'licenses_company_status' });
  } catch {
    /* already created */
  }
};

export const down = async (db: Db): Promise<void> => {
  try {
    await db.collection('licenses').drop();
  } catch {
    /* already dropped */
  }
};
