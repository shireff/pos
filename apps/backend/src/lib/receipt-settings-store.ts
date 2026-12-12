import { ReceiptSettings, type ReceiptFontFamily, type ReceiptFontSize } from '@packages/domain-identity';
import { getMongoDb } from './cloud-db';

/**
 * The tenant's receipt settings, read and written from the tenant's own row.
 *
 * There is no platform-side copy: the master console calls `load` too, which is
 * why an Owner's change shows up there on the next read with no synchronisation
 * step between the two.
 */
export class MongoReceiptSettingsStore {
  public async load(companyId: string): Promise<ReceiptSettings> {
    const db = await getMongoDb();
    const doc = await db.collection<Record<string, unknown>>('receipt_settings').findOne({
      company_id: companyId,
    });

    if (!doc) {
      // A tenant created before these settings existed prints the way every
      // receipt printed before them: the printer's default face at normal size.
      return ReceiptSettings.defaults(companyId);
    }

    return ReceiptSettings.reconstitute({
      id: String(doc._id),
      companyId: String(doc.company_id),
      fontFamily: doc.font_family as ReceiptFontFamily,
      fontSize: doc.font_size as ReceiptFontSize,
      updatedByUserId: doc.updated_by_user_id ? String(doc.updated_by_user_id) : null,
      createdAt: doc.created_at instanceof Date ? doc.created_at.toISOString() : new Date().toISOString(),
      updatedAt: doc.updated_at instanceof Date ? doc.updated_at.toISOString() : new Date().toISOString(),
    });
  }

  public async save(settings: ReceiptSettings): Promise<void> {
    const db = await getMongoDb();
    const now = new Date(settings.updatedAt);
    await db.collection('receipt_settings').updateOne(
      { company_id: settings.companyId },
      {
        $set: {
          _id: settings.id,
          company_id: settings.companyId,
          font_family: settings.fontFamily,
          font_size: settings.fontSize,
          updated_by_user_id: settings.updatedByUserId,
          updated_at: now,
        },
        $setOnInsert: { created_at: new Date(settings.createdAt) },
      },
      { upsert: true },
    );
  }
}

/** The wire shape of the settings, identical for the tenant app and the master console. */
export function serializeReceiptSettings(settings: ReceiptSettings): {
  fontFamily: ReceiptFontFamily;
  fontSize: ReceiptFontSize;
  updatedAt: string;
  updatedByUserId: string | null;
} {
  return {
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize,
    updatedAt: settings.updatedAt,
    updatedByUserId: settings.updatedByUserId,
  };
}
