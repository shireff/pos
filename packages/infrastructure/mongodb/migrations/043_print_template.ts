import { Db } from 'mongodb';

/**
 * The tenant's print layout, declared on the company document.
 *
 * The layout is a per-tenant setting, and the tenant's own row is where its
 * settings live: the master panel reads it there, a shop's own settings screen
 * writes it there, and the till reads the same row when it prints. A second store
 * for tenant settings would be one more thing to keep in step.
 *
 * The `companies` validator refuses properties it does not declare, so the field
 * has to be declared here or every save is rejected by the database. The
 * validator is merged rather than replaced, the way 030 merged `slug`: the
 * platform panel's own fields must survive this migration.
 *
 * The layout itself is validated in the domain, not by the database: the model
 * repairs a stored layout that hides something protected and reports what it
 * changed, which a JSON schema cannot do.
 */
const PRINT_TEMPLATE_SCHEMA = {
  bsonType: 'object',
  required: ['revision'],
  properties: {
    template: { bsonType: ['object', 'null'] },
    revision: { bsonType: 'int', minimum: 0 },
    updated_at: { bsonType: 'string' },
    updated_by: { bsonType: 'string' },
    // Previous layouts, newest last, capped by the store: the shop's own work is
    // data, and an edit that goes wrong should be readable rather than lost.
    history: { bsonType: 'array' },
  },
  additionalProperties: false,
};

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: 'companies' }).toArray();
  const options = (existing[0] as { options?: Record<string, unknown> } | undefined)?.options;
  const validator = (options?.validator as { $jsonSchema?: Record<string, unknown> } | undefined)?.$jsonSchema;

  if (!validator) {
    // A database whose companies collection was created without a validator needs
    // nothing: the field is simply allowed.
    return;
  }

  const properties = (validator.properties ?? {}) as Record<string, unknown>;
  if (properties.print_template) return;

  await db.command({
    collMod: 'companies',
    validator: {
      $jsonSchema: {
        ...validator,
        properties: { ...properties, print_template: PRINT_TEMPLATE_SCHEMA },
      },
    },
    validationLevel: options?.validationLevel ?? 'moderate',
    validationAction: options?.validationAction ?? 'error',
  });
};

export const down = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: 'companies' }).toArray();
  const options = (existing[0] as { options?: Record<string, unknown> } | undefined)?.options;
  const validator = (options?.validator as { $jsonSchema?: Record<string, unknown> } | undefined)?.$jsonSchema;
  if (!validator) return;
  const properties = { ...((validator.properties ?? {}) as Record<string, unknown>) };
  delete properties.print_template;
  await db.command({
    collMod: 'companies',
    validator: { $jsonSchema: { ...validator, properties } },
    validationLevel: options?.validationLevel ?? 'moderate',
    validationAction: options?.validationAction ?? 'error',
  });
};
