import { Db } from 'mongodb';

/**
 * The delivery note (بضاعة مسلمة).
 *
 * A wholesaler hands the goods over and invoices later. The note is the paper
 * the customer signs, and it carries the cost the goods left at, because the
 * invoice that follows has to clear exactly that much out of 118 rather than
 * recompute it from a stock valuation that has moved since.
 *
 * Status only moves forward: draft, issued, invoiced, or cancelled before the
 * goods left.
 */
const COLLECTION = 'delivery_notes';
const PIASTERS = { bsonType: ['int', 'long'] };
const QUANTITY = { bsonType: ['int', 'long', 'double'] };

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length > 0) return;

  await db.createCollection(COLLECTION, {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          '_id',
          'company_id',
          'branch_id',
          'warehouse_id',
          'customer_id',
          'note_number',
          'lines',
          'status',
          'created_at',
        ],
        properties: {
          _id: { bsonType: 'string' },
          company_id: { bsonType: 'string', minLength: 1 },
          branch_id: { bsonType: 'string', minLength: 1 },
          warehouse_id: { bsonType: 'string', minLength: 1 },
          customer_id: { bsonType: 'string', minLength: 1 },
          note_number: { bsonType: 'string', minLength: 1 },
          lines: {
            bsonType: 'array',
            minItems: 1,
            items: {
              bsonType: 'object',
              required: ['product_id', 'product_variant_id', 'quantity', 'unit_price_piasters'],
              properties: {
                product_id: { bsonType: 'string' },
                product_variant_id: { bsonType: 'string' },
                quantity: QUANTITY,
                unit_price_piasters: PIASTERS,
              },
            },
          },
          status: { bsonType: 'string', enum: ['draft', 'issued', 'invoiced', 'cancelled'] },
          issued_at: { bsonType: ['date', 'null'] },
          cost_piasters: { ...PIASTERS, description: 'What the goods on this note cost when they left.' },
          invoice_order_id: { bsonType: ['string', 'null'] },
          cancelled_at: { bsonType: ['date', 'null'] },
          created_at: { bsonType: 'date' },
        },
        additionalProperties: false,
      },
    },
    validationLevel: 'strict',
    validationAction: 'error',
  });

  await db.collection(COLLECTION).createIndex({ company_id: 1, note_number: 1 }, { unique: true });
  await db.collection(COLLECTION).createIndex({ company_id: 1, customer_id: 1, status: 1 });
};

export const down = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;
  await db.dropCollection(COLLECTION);
};
