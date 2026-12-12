import { CollectionInfo, Db } from 'mongodb';

/**
 * Declares the customer's registered tax identity.
 *
 * A standard (B2B) tax invoice has to name the buyer: name, address, tax
 * registration number, and the commercial register number a shop prints beside
 * it. The customer record is where the shop maintains those facts, so the sale
 * can copy them at issue time instead of asking the cashier to retype them.
 *
 * The whole identity is one subdocument rather than loose columns: it is one
 * fact with a market-specific shape, and a half-populated set of loose fields is
 * exactly what a printed invoice must never be built from.
 *
 * Optional, because every customer recorded before this migration has none.
 */
export const up = async (db: Db): Promise<void> => {
  const [existing] = (await db.listCollections({ name: 'customers' }).toArray()) as CollectionInfo[];
  const schema = existing?.options?.validator?.$jsonSchema;
  if (!schema?.properties || schema.properties.tax_identity) return;

  await db.command({
    collMod: 'customers',
    validator: {
      $jsonSchema: {
        ...schema,
        properties: {
          ...schema.properties,
          tax_identity: {
            bsonType: ['object', 'null'],
            properties: {
              name: { bsonType: 'string' },
              type: { bsonType: 'string', enum: ['business', 'individual', 'foreign'] },
              taxRegistrationNumber: { bsonType: ['string', 'null'] },
              commercialRegisterNumber: { bsonType: ['string', 'null'] },
              nationalId: { bsonType: ['string', 'null'] },
              address: {
                bsonType: ['object', 'null'],
                properties: {
                  countryCode: { bsonType: 'string' },
                  governorate: { bsonType: ['string', 'null'] },
                  city: { bsonType: ['string', 'null'] },
                  district: { bsonType: ['string', 'null'] },
                  street: { bsonType: ['string', 'null'] },
                  buildingNumber: { bsonType: ['string', 'null'] },
                  postalCode: { bsonType: ['string', 'null'] },
                  additionalNumber: { bsonType: ['string', 'null'] },
                },
              },
            },
          },
        },
      },
    },
    validationLevel: existing?.options?.validationLevel ?? 'strict',
    validationAction: 'error',
  });
};

export const down = async (_db: Db): Promise<void> => {
  // The field stays: a customer already carries the identity an invoice was issued with.
};
