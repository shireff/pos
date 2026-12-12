import { CollectionInfo, Db } from 'mongodb';

/**
 * Gives every company the payment methods it may offer at the till.
 *
 * The master panel decides this per client; the company document carries the
 * answer so it replicates to the shop's machine with the currency and the
 * language. Every company that already exists is a shop that was taking money
 * before the field existed, and cash and card are what every shop takes, so that
 * is what they are given. A company created later is provisioned with the same
 * pair, which is why the default lives in the sales domain as one constant and
 * not here.
 *
 * Idempotent: a company that already holds the field is skipped, and the
 * validator is amended only when the property is missing.
 */
const DEFAULT_ENABLED_TENDER_TYPES = ['cash', 'card'];

export const up = async (db: Db): Promise<void> => {
  const [existing] = (await db
    .listCollections({ name: 'companies' })
    .toArray()) as CollectionInfo[];
  const schema = existing?.options?.validator?.$jsonSchema;
  if (schema?.properties && !schema.properties.enabled_tender_types) {
    await db.command({
      collMod: 'companies',
      validator: {
        $jsonSchema: {
          ...schema,
          properties: {
            ...schema.properties,
            enabled_tender_types: {
              bsonType: 'array',
              items: {
                bsonType: 'string',
                enum: [
                  'cash',
                  'card',
                  'vodafone_cash',
                  'orange_cash',
                  'etisalat_cash',
                  'we_pay',
                  'instapay',
                  'bank_transfer',
                  'customer_credit',
                  'store_credit',
                ],
              },
              uniqueItems: true,
            },
          },
        },
      },
      validationLevel: existing?.options?.validationLevel ?? 'strict',
      validationAction: 'error',
    });
  }

  await db
    .collection('companies')
    .updateMany(
      { enabled_tender_types: { $exists: false } },
      { $set: { enabled_tender_types: DEFAULT_ENABLED_TENDER_TYPES } },
    );
};

/**
 * Puts the companies back the way they were.
 *
 * The runner refuses a migration that cannot be rolled back, and it is right to:
 * without this the whole chain stops loading and a fresh install cannot migrate
 * at all. Rolling back drops the field it added and takes the property back out of
 * the validator, in that order, so no document is left that the validator refuses.
 */
export const down = async (db: Db): Promise<void> => {
  const [existing] = (await db
    .listCollections({ name: 'companies' })
    .toArray()) as CollectionInfo[];

  await db
    .collection('companies')
    .updateMany(
      { enabled_tender_types: { $exists: true } },
      { $unset: { enabled_tender_types: '' } },
    );

  const schema = existing?.options?.validator?.$jsonSchema;
  if (schema?.properties && schema.properties.enabled_tender_types) {
    const { enabled_tender_types: _removed, ...properties } = schema.properties;
    await db.command({
      collMod: 'companies',
      validator: { $jsonSchema: { ...schema, properties } },
      validationLevel: existing?.options?.validationLevel ?? 'strict',
      validationAction: 'error',
    });
  }
};
