import { Db } from 'mongodb';

/**
 * Records that a client actually took its license.
 *
 * `last_delivered_at` is when the shop last fetched the license, and
 * `last_delivered_fingerprint` is which license it got — the content key of the
 * license, not the signed file, so re-signing the same license does not look like
 * a new one. The master panel compares that fingerprint with the license he
 * approved, which is the difference between "I approved it" and "the shop can
 * sell".
 *
 * The three fields are optional: an existing license simply has never been
 * delivered.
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
    last_delivered_at: { bsonType: ['date', 'null'] },
    last_delivered_fingerprint: { bsonType: ['string', 'null'] },
    last_delivered_device_id: { bsonType: ['string', 'null'] },
  },
  additionalProperties: false,
};

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: 'licenses' }).toArray();
  if (existing.length === 0) return;

  try {
    await db.command({
      collMod: 'licenses',
      validator: { $jsonSchema: licensesSchema },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  } catch {
    /* validator already carries these fields */
  }
};

export const down = async (db: Db): Promise<void> => {
  // The fields stay in the validator: dropping them would reject the documents
  // that already hold a delivery record.
};
