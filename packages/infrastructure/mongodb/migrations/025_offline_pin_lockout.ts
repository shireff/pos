import { Db } from 'mongodb';

/**
 * Phase 20 — the offline PIN fields on a user.
 *
 * The users validator forbids properties it does not declare, and it declared
 * neither the PIN hash nor any lockout state, so the offline PIN could not be
 * stored at all: SetOfflinePin hashed a PIN and the write was rejected (or, on a
 * database without validators, silently accepted and then never read back).
 *
 * Three properties are added:
 *
 *  - offline_pin_hash: the scrypt hash of the PIN. Never the PIN (Security.md §2.2).
 *  - offline_pin_failed_attempts: failures since the last success, kept on the
 *    record so a restart does not reset the count.
 *  - offline_pin_locked_until: when the lockout ends, or null. An expiry rather
 *    than a state flag, because nothing runs to clear a flag on a device that has
 *    no network.
 *
 * Additive only. Nothing is dropped and no existing requirement changes.
 */
const COLLECTION = 'users';

const NEW_PROPERTIES = {
  offline_pin_hash: { bsonType: ['string', 'null'] },
  offline_pin_failed_attempts: { bsonType: 'int' },
  offline_pin_locked_until: { bsonType: ['date', 'null'] },
} as const;

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: COLLECTION }).toArray();
  if (existing.length === 0) return;

  const options = (existing[0] as { options?: Record<string, unknown> }).options ?? {};
  const validator = (options.validator as { $jsonSchema?: Record<string, any> } | undefined)
    ?.$jsonSchema;
  if (!validator) return;

  const properties = (validator.properties ?? {}) as Record<string, unknown>;
  const missing = Object.fromEntries(
    Object.entries(NEW_PROPERTIES).filter(([key]) => !properties[key]),
  );
  if (Object.keys(missing).length === 0) return;

  await db.command({
    collMod: COLLECTION,
    validator: {
      $jsonSchema: {
        ...validator,
        properties: { ...properties, ...missing },
      },
    },
    validationLevel: options.validationLevel ?? 'moderate',
    validationAction: options.validationAction ?? 'error',
  });
};

export const down = async (): Promise<void> => {
  // Removing the properties would make every stored PIN hash invalid to the
  // validator, so rollback is deliberately a no-op.
};
