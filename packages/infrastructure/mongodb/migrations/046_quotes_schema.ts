import { Db } from 'mongodb';

/**
 * Quotes: a price offered, kept apart from orders and from the invoice series.
 *
 * A quote has no fiscal identity and never touches stock, so it lives in its own
 * collection with its own number series. Converting one links it to the order it
 * became; the quote is never deleted, so the trail from price offered to money
 * taken survives.
 */
const COLLECTION = 'quotes';

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) {
    await db.createCollection(COLLECTION, {
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          required: ['_id', 'company_id', 'branch_id', 'quote_number', 'status', 'valid_until'],
          properties: {
            _id: { bsonType: 'string' },
            company_id: { bsonType: 'string', minLength: 1 },
            branch_id: { bsonType: 'string', minLength: 1 },
            quote_number: { bsonType: 'string', minLength: 1 },
            customer_id: { bsonType: ['string', 'null'] },
            customer_name: { bsonType: ['string', 'null'] },
            created_by_user_id: { bsonType: 'string' },
            status: {
              bsonType: 'string',
              enum: ['draft', 'sent', 'converted', 'expired', 'cancelled'],
            },
            valid_until: { bsonType: 'date' },
            converted_order_id: { bsonType: ['string', 'null'] },
            notes: { bsonType: ['string', 'null'] },
            created_at: { bsonType: 'date' },
            updated_at: { bsonType: 'date' },
          },
        },
      },
    });
  }

  await db.collection(COLLECTION).createIndex({ company_id: 1, branch_id: 1, status: 1, created_at: -1 });
  await db.collection(COLLECTION).createIndex({ company_id: 1, quote_number: 1 }, { unique: true });
};

export const down = async (db: Db): Promise<void> => {
  await db.collection(COLLECTION).drop().catch(() => undefined);
};
