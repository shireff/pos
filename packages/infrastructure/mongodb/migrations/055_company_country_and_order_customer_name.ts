import { CollectionInfo, Db } from 'mongodb';

/**
 * Two facts a document needs, both recorded on the record that owns them.
 *
 * `companies.country_code` is the country the shop trades in, which decides
 * whose tax rules its invoices follow. It is a fact about the shop, not a
 * conclusion drawn from which integrations are configured: a Saudi tenant that
 * has not onboarded to ZATCA yet is still a Saudi tenant.
 *
 * `orders.customer_name` is the customer's name as the sale recorded it, so a
 * simplified invoice prints the name the customer gave and a reprint does not
 * change when the customer record is edited.
 *
 * Existing rows are backfilled rather than left null: a company that already
 * holds ZATCA settings was issuing Saudi invoices, so it is Saudi; everything
 * else follows the product's default regime, Egypt.
 */
export const up = async (db: Db): Promise<void> => {
  // ── companies.country_code ────────────────────────────────────────────────
  const [companies] = (await db.listCollections({ name: 'companies' }).toArray()) as CollectionInfo[];
  const companySchema = companies?.options?.validator?.$jsonSchema;
  if (companySchema?.properties && !companySchema.properties.country_code) {
    await db.command({
      collMod: 'companies',
      validator: {
        $jsonSchema: {
          ...companySchema,
          properties: {
            ...companySchema.properties,
            country_code: { bsonType: 'string', enum: ['EG', 'SA'] },
          },
        },
      },
      validationLevel: companies?.options?.validationLevel ?? 'strict',
      validationAction: 'error',
    });
  }

  // Read rather than distinct(): the schema-manifest generator runs these
  // migrations against a stub driver that implements the cursor, not distinct.
  const saudiRows = await db
    .collection<{ company_id?: string }>('zatca_settings')
    .find({}, { projection: { company_id: 1 } })
    .toArray();
  const saudiCompanies = [...new Set(saudiRows.map((row) => row.company_id).filter(Boolean))];
  if (saudiCompanies.length > 0) {
    await db
      .collection('companies')
      .updateMany(
        { _id: { $in: saudiCompanies as unknown as never[] }, country_code: { $exists: false } },
        { $set: { country_code: 'SA' } },
      );
  }
  await db
    .collection('companies')
    .updateMany({ country_code: { $exists: false } }, { $set: { country_code: 'EG' } });

  // ── orders.customer_name ──────────────────────────────────────────────────
  const [orders] = (await db.listCollections({ name: 'orders' }).toArray()) as CollectionInfo[];
  const orderSchema = orders?.options?.validator?.$jsonSchema;
  if (orderSchema?.properties && !orderSchema.properties.customer_name) {
    await db.command({
      collMod: 'orders',
      validator: {
        $jsonSchema: {
          ...orderSchema,
          properties: {
            ...orderSchema.properties,
            customer_name: { bsonType: ['string', 'null'] },
          },
        },
      },
      validationLevel: orders?.options?.validationLevel ?? 'strict',
      validationAction: 'error',
    });
  }
};

export const down = async (_db: Db): Promise<void> => {
  // The fields stay: a tenant's country and a sale's customer name are facts
  // already used by documents that have been printed.
};
