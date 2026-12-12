import { CollectionInfo, Db } from 'mongodb';
import { Identifier } from '@packages/shared-kernel';

/**
 * Gives every company the cash supplier, and suppliers the fields to keep one.
 *
 * Two things are true of a supplier that the schema did not describe:
 *
 *  - Every purchase names a supplier, and a shop that has just been provisioned
 *    has entered none. The cash supplier is the one it falls back to, so it is
 *    created with the tenant (tenant-provisioning.ts) and backfilled here for the
 *    tenants that already exist. It is marked `is_cash`, which is what makes it
 *    uneditable and undeletable in the aggregate rather than only in a screen.
 *  - Deleting a supplier a purchase already names would leave that purchase
 *    without a vendor. Those are archived instead, which is what `is_archived`
 *    and `archived_at` record.
 *
 * `phone` loses its minimum length at the same time: the cash supplier is not a
 * vendor and has no number to record, and inventing one would put a placeholder
 * in a field the shop reads. Every supplier the API creates still requires a
 * phone, and the API is where a shop writes one.
 *
 * `email`, `address` and `tax_id` accept null: the repository writes an absent
 * field as null, and the validator refused that, so a supplier entered without an
 * email could not be saved at all.
 *
 * Idempotent: the validator is amended only when the field is missing, and a
 * company that already has its cash supplier is skipped.
 */
const CASH_SUPPLIER_NAME = { ar: 'مورد نقدي', en: 'Cash Supplier' };

export const up = async (db: Db): Promise<void> => {
  const [existing] = (await db
    .listCollections({ name: 'suppliers' })
    .toArray()) as CollectionInfo[];
  const schema = existing?.options?.validator?.$jsonSchema;
  if (schema?.properties && !schema.properties.is_cash) {
    await db.command({
      collMod: 'suppliers',
      validator: {
        $jsonSchema: {
          ...schema,
          properties: {
            ...schema.properties,
            phone: { bsonType: 'string' },
            email: { bsonType: ['string', 'null'] },
            address: { bsonType: ['string', 'null'] },
            tax_id: { bsonType: ['string', 'null'] },
            is_cash: { bsonType: 'bool' },
            is_archived: { bsonType: 'bool' },
            archived_at: { bsonType: ['date', 'null'] },
          },
        },
      },
      validationLevel: existing?.options?.validationLevel ?? 'strict',
      validationAction: 'error',
    });
  }

  const companies = await db
    .collection<{ _id: unknown; default_currency?: string }>('companies')
    .find({ is_deleted: { $ne: true } }, { projection: { _id: 1, default_currency: 1 } })
    .toArray();

  for (const company of companies) {
    const companyId = String(company._id);
    const cash = await db
      .collection('suppliers')
      .findOne({ company_id: companyId, is_cash: true }, { projection: { _id: 1 } });
    if (cash) continue;

    const now = new Date();
    await db.collection<Record<string, unknown> & { _id: string }>('suppliers').insertOne({
      _id: Identifier.generate(),
      company_id: companyId,
      name: { ...CASH_SUPPLIER_NAME },
      phone: '',
      payment_terms_days: 0,
      currency: company.default_currency ?? 'EGP',
      is_active: true,
      is_cash: true,
      is_archived: false,
      archived_at: null,
      contacts: [],
      hlc_timestamp: now.toISOString(),
      sync_version: 1,
      created_at: now,
      updated_at: now,
    });
  }
};

/**
 * Nothing to undo.
 *
 * The cash supplier is now referenced by purchases raised against it and is the
 * fallback every purchase names, so removing the rows on a rollback would leave
 * live documents pointing at nothing. The fields stay too: an archived supplier
 * is archived because a purchase names it.
 */
export const down = async (_db: Db): Promise<void> => {
  /* deliberately empty */
};
