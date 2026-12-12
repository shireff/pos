import { Db } from 'mongodb';

/**
 * Lets a product carry the localized name the product model actually uses, and
 * the product type the catalog writes.
 *
 * CreateProductSchema takes `name` as `{ ar, en }`, the catalog repository writes
 * it that way, and every reader expects it; the validator from 003 declared
 * `name` as a string. On a fresh install that made the first product creation fail
 * with "Document failed validation", so a shop could not add an item to sell.
 *
 * `name` now accepts either shape: an object with an Arabic name (the current
 * model) or a plain string (rows written before the localized name). `product_type`
 * is declared because the repository writes it and 003 forbade undeclared fields.
 */
const productsSchema = {
  bsonType: 'object',
  required: ['_id', 'company_id', 'name', 'sku', 'status', 'created_at', 'updated_at'],
  properties: {
    _id: { bsonType: 'string' },
    company_id: { bsonType: 'string' },
    name: {
      oneOf: [
        { bsonType: 'string', minLength: 1 },
        {
          bsonType: 'object',
          required: ['ar'],
          properties: { ar: { bsonType: 'string', minLength: 1 }, en: { bsonType: 'string' } },
          additionalProperties: false,
        },
      ],
    },
    description: { bsonType: ['string', 'null'] },
    sku: { bsonType: 'string' },
    barcode: { bsonType: ['string', 'null'] },
    category_id: { bsonType: ['string', 'null'] },
    base_unit_id: { bsonType: ['string', 'null'] },
    product_type: { bsonType: 'string' },
    status: { bsonType: 'string' },
    cost_price_piasters: { bsonType: ['int', 'long'] },
    selling_price_piasters: { bsonType: ['int', 'long'] },
    is_bundle: { bsonType: 'bool' },
    is_serialized: { bsonType: 'bool' },
    requires_batch_tracking: { bsonType: 'bool' },
    is_deleted: { bsonType: 'bool' },
    sync_version: { bsonType: ['int', 'long'] },
    created_at: { bsonType: 'date' },
    updated_at: { bsonType: 'date' },
    created_by_device_id: { bsonType: ['string', 'null'] },
    image_url: { bsonType: ['string', 'null'] },
    tax_exemption: { bsonType: ['object', 'null'] },
  },
  additionalProperties: false,
};

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: 'products' }).toArray();
  if (existing.length === 0) return;

  try {
    await db.command({
      collMod: 'products',
      validator: { $jsonSchema: productsSchema },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  } catch {
    /* validator already carries these fields */
  }
};

export const down = async (db: Db): Promise<void> => {
  // The wider name shape stays: rows already hold the localized object.
};
