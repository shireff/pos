import { Db } from 'mongodb';

/**
 * Tenant identity: a client's slug, and the tenant's receipt settings.
 *
 * A tenant is a client of the platform, and its slug is the only identifier it has
 * — the left-most label of the link its people sign in on, and the value a desktop
 * or offline install is licensed for. 027 declared the field so the master console
 * could write it; nothing made it unique, so two clients could have been handed the
 * same link. This migration makes it unique across the platform and names the rows
 * that predate it.
 *
 * It also creates `receipt_settings`, the Owner's receipt font and size, one row per
 * tenant. The master console reads that row directly rather than keeping a copy,
 * which is why it lives with the tenant rather than beside the platform's own
 * tables.
 *
 * The companies validator is merged rather than replaced: it refuses properties it
 * does not declare, and 027 put `pos_limits` on it. Replacing the validator here
 * would silently un-declare the master panel's own field.
 */

/** Slug rules, restated for the one-time backfill of rows that predate the field. */
function legacySlug(name: string, id: string): string {
  const base = (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const suffix = id.replace(/[^a-z0-9]/gi, '').slice(-4).toLowerCase();
  return base.length >= 3 ? `${base}-${suffix}` : `tenant-${suffix}`;
}

export const up = async (db: Db): Promise<void> => {
  // ── companies.slug ────────────────────────────────────────────────────────
  const companies = db.collection('companies');

  const existingCollections = await db.listCollections({ name: 'companies' }).toArray();
  const options = (existingCollections[0] as { options?: Record<string, unknown> } | undefined)
    ?.options;
  const validator = (options?.validator as { $jsonSchema?: Record<string, unknown> } | undefined)
    ?.$jsonSchema;

  if (validator) {
    const properties = (validator.properties ?? {}) as Record<string, unknown>;
    if (!properties.slug) {
      await db.command({
        collMod: 'companies',
        validator: {
          $jsonSchema: {
            ...validator,
            properties: {
              ...properties,
              slug: { bsonType: 'string', minLength: 3, maxLength: 32 },
            },
          },
        },
        validationLevel: options?.validationLevel ?? 'moderate',
        validationAction: options?.validationAction ?? 'error',
      });
    }
  }

  // Every tenant that existed before the field gets a link. A collision is nudged
  // rather than dropped: a tenant without a slug cannot sign anyone in at all.
  const unslugged = await companies.find({ slug: { $exists: false } }).toArray();
  for (const doc of unslugged) {
    const id = String(doc._id);
    const base = legacySlug(String(doc.name ?? ''), id);
    let candidate = base;
    let attempt = 1;
    while (await companies.findOne({ slug: candidate, _id: { $ne: doc._id } })) {
      attempt += 1;
      candidate = `${base}-${attempt}`;
    }
    await companies.updateOne({ _id: doc._id }, { $set: { slug: candidate } });
  }

  try {
    await companies.createIndex({ slug: 1 }, { unique: true, sparse: true });
  } catch {
    // index may already exist
  }

  // ── receipt_settings ──────────────────────────────────────────────────────
  const name = 'receipt_settings';
  const schema: Record<string, unknown> = {
    bsonType: 'object',
    required: ['_id', 'company_id', 'font_family', 'font_size', 'created_at', 'updated_at'],
    properties: {
      _id: { bsonType: 'string' },
      company_id: { bsonType: 'string', minLength: 1 },
      // ESC/POS font face: A is the printer's default, B its condensed face.
      font_family: { bsonType: 'string', enum: ['A', 'B'] },
      // Character height multiplier, width left at 1.
      font_size: { bsonType: 'int', minimum: 1, maximum: 3 },
      updated_by_user_id: { bsonType: ['string', 'null'] },
      created_at: { bsonType: 'date' },
      updated_at: { bsonType: 'date' },
    },
    additionalProperties: false,
  };

  const existing = await db.listCollections({ name }).toArray();
  if (existing.length === 0) {
    await db.createCollection(name, {
      validator: { $jsonSchema: schema },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  } else {
    try {
      await db.command({
        collMod: name,
        validator: { $jsonSchema: schema },
        validationLevel: 'moderate',
        validationAction: 'error',
      });
    } catch {
      // collection already aligned
    }
  }

  try {
    // One row per tenant: the settings are the tenant's, not per branch or per till.
    await db.collection(name).createIndex({ company_id: 1 }, { unique: true });
  } catch {
    // index may already exist
  }
};

export const down = async (db: Db): Promise<void> => {
  try {
    await db.command({ collMod: 'receipt_settings', validator: {}, validationLevel: 'off' });
  } catch {
    // ignore
  }
  await db.dropCollection('receipt_settings').catch(() => undefined);

  try {
    await db.collection('companies').dropIndex('slug_1');
  } catch {
    // ignore
  }
};
