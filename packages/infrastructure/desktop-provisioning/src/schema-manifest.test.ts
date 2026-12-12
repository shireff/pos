import { describe, it, expect } from 'vitest';
import { pathToFileURL } from 'url';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { MIGRATION_ORDER } from '@packages/infrastructure-mongodb/src/migration-registry';
import { createRecordingDb } from './recording-db';
import { buildExpectedSchema, compareSchema, loadExpectedSchema, schemaFingerprint } from './schema-manifest';

const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../mongodb/migrations',
);

async function recordMigrations() {
  const { db, recorded } = createRecordingDb();
  for (const entry of MIGRATION_ORDER) {
    const fileUrl = pathToFileURL(path.join(migrationsDir, `${entry.name}.ts`)).href;
    const mod = (await import(fileUrl)) as { up: (database: typeof db) => Promise<void> };
    await mod.up(db);
  }
  return recorded();
}

describe('expected schema manifest', () => {
  it('matches what the migrations create today', async () => {
    const recorded = await recordMigrations();
    const expected = buildExpectedSchema(recorded, MIGRATION_ORDER.map((entry) => entry.name));
    const committed = loadExpectedSchema();

    // If this fails, the migrations changed and the manifest must be regenerated:
    //   node scripts/desktop/generate-schema-manifest.mjs
    expect(committed.collections).toEqual(expected.collections);
    expect(committed.totals).toEqual(expected.totals);
    expect(schemaFingerprint(committed)).toBe(schemaFingerprint(expected));
  });

  it('declares every required field the validators forbid leaving out', async () => {
    // A validator that requires a field and also sets additionalProperties:false
    // without declaring it can never accept a document. 005 did exactly that for
    // stock_movement_events.occurred_at and no sale could be recorded on a fresh
    // database.
    const recorded = await recordMigrations();
    const contradictions = recorded.collections
      .filter((collection) => collection.additionalPropertiesForbidden)
      .flatMap((collection) =>
        collection.required
          .filter((field) => !collection.fields.includes(field))
          .map((field) => `${collection.name}.${field}`),
      );
    expect(contradictions).toEqual([]);
  });

  it('reports a missing collection and a missing index', () => {
    const expected = loadExpectedSchema();
    const actual = {
      collections: new Map<string, Array<{ name: string; key: Record<string, number> }>>(),
    };
    const result = compareSchema(expected, actual);
    expect(result.ok).toBe(false);
    expect(result.missingCollections.length).toBe(expected.totals.collections);
  });

  it('tolerates the ledger and collections a migration adds conditionally', () => {
    const expected = loadExpectedSchema();
    const actual = {
      collections: new Map(
        expected.collections.map((collection) => [
          collection.name,
          collection.indexes.map((index) => ({ name: index.name, key: index.key })),
        ]),
      ),
    };
    actual.collections.set('_migrations', []);
    const result = compareSchema(expected, actual);
    expect(result.ok).toBe(true);
    expect(result.extraCollections).toEqual([]);
  });
});
