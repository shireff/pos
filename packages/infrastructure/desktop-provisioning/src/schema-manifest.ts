import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { Db } from 'mongodb';
import type { RecordedSchema } from './recording-db';
import { ProvisioningError } from './errors';
import { moduleRelative } from './runtime-paths';

export interface SchemaIndexSpec {
  readonly name: string;
  readonly key: Record<string, number>;
  readonly options: Record<string, unknown>;
}

export interface SchemaCollectionSpec {
  readonly name: string;
  readonly fields: string[];
  readonly indexes: SchemaIndexSpec[];
}

export interface ExpectedSchema {
  readonly generatedFrom: string[];
  readonly collections: SchemaCollectionSpec[];
  readonly totals: { readonly collections: number; readonly indexes: number };
}

/** MongoDB's default index name for a key pattern, e.g. {a:1,b:-1} -> "a_1_b_-1". */
export function defaultIndexName(key: Record<string, number>): string {
  return Object.entries(key)
    .map(([field, direction]) => `${field}_${direction}`)
    .join('_');
}

function normaliseIndex(index: {
  key: Record<string, number>;
  options?: Record<string, unknown>;
}): SchemaIndexSpec {
  const options = index.options ?? {};
  const name = typeof options.name === 'string' ? options.name : defaultIndexName(index.key);
  return { name, key: index.key, options };
}

/** Turns a recorded run of the migrations into the committed manifest. */
export function buildExpectedSchema(recorded: RecordedSchema, migrationNames: string[]): ExpectedSchema {
  const collections = recorded.collections.map((collection) => ({
    name: collection.name,
    fields: [...collection.fields].sort(),
    indexes: collection.indexes
      .map(normaliseIndex)
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
  return {
    generatedFrom: migrationNames,
    collections,
    totals: {
      collections: collections.length,
      indexes: collections.reduce((total, entry) => total + entry.indexes.length, 0),
    },
  };
}

/**
 * Where the generated manifest lives.
 *
 * Resolved like the migrations: the file next to this module when running from
 * source, the packaged copy in an installed app, and the repository path as the
 * development fallback. A bundler moves import.meta.url, so the module-relative
 * path alone is not enough.
 */
export function expectedSchemaPath(): string {
  const candidates = [
    process.env.SMART_RETAIL_SCHEMA_MANIFEST,
    moduleRelative('../schema/expected-schema.json'),
    // The installer's layout: the manifest sits next to the bundle that reads it.
    process.argv[1] ? path.join(path.dirname(process.argv[1]), 'schema', 'expected-schema.json') : undefined,
    process.execPath
      ? path.join(
          path.dirname(process.execPath),
          'binaries',
          'provisioner',
          'schema',
          'expected-schema.json',
        )
      : undefined,
    process.execPath
      ? `${path.dirname(process.execPath)}${path.sep}resources${path.sep}schema${path.sep}expected-schema.json`
      : undefined,
    path.resolve(process.cwd(), 'packages/infrastructure/desktop-provisioning/schema/expected-schema.json'),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new ProvisioningError(
    'SCHEMA_MISMATCH',
    `The expected schema manifest was not found. Looked in: ${candidates.join(', ')}. The installation package is incomplete; reinstall it.`,
  );
}

export function loadExpectedSchema(): ExpectedSchema {
  return JSON.parse(fs.readFileSync(expectedSchemaPath(), 'utf-8')) as ExpectedSchema;
}

/** Stable fingerprint, recorded in the provisioning state file. */
export function schemaFingerprint(schema: ExpectedSchema): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ collections: schema.collections }))
    .digest('hex');
}

export interface ActualIndex {
  readonly name: string;
  readonly key: Record<string, number>;
}

export interface ActualSchema {
  readonly collections: Map<string, ActualIndex[]>;
}

/** What the live database actually has, as created by the migrations. */
export async function readActualSchema(db: Db): Promise<ActualSchema> {
  const collections = new Map<string, ActualIndex[]>();
  const infos = await db.listCollections().toArray();
  for (const info of infos) {
    if (info.name.startsWith('system.')) continue;
    const indexes = await db.collection(info.name).indexes();
    collections.set(
      info.name,
      indexes
        .filter((index) => index.name !== '_id_')
        .map((index) => ({ name: index.name ?? '', key: index.key as Record<string, number> })),
    );
  }
  return { collections };
}

export interface SchemaComparison {
  readonly ok: boolean;
  readonly missingCollections: string[];
  readonly missingIndexes: Array<{ collection: string; index: string }>;
  readonly extraCollections: string[];
}

/**
 * Compares the live database with the manifest.
 *
 * Missing collections and missing indexes are failures: the shop would run with
 * a query that has no index, or hit a collection that does not exist. Extra
 * collections are reported but tolerated, because a migration may create one
 * that the manifest run did not record (for example a conditional index build).
 */
export function compareSchema(expected: ExpectedSchema, actual: ActualSchema): SchemaComparison {
  const missingCollections: string[] = [];
  const missingIndexes: Array<{ collection: string; index: string }> = [];

  for (const collection of expected.collections) {
    const actualIndexes = actual.collections.get(collection.name);
    if (!actualIndexes) {
      missingCollections.push(collection.name);
      continue;
    }
    const names = new Set(actualIndexes.map((index) => index.name));
    const keys = new Set(actualIndexes.map((index) => defaultIndexName(index.key)));
    for (const index of collection.indexes) {
      if (!names.has(index.name) && !keys.has(defaultIndexName(index.key))) {
        missingIndexes.push({ collection: collection.name, index: index.name });
      }
    }
  }

  const expectedNames = new Set(expected.collections.map((collection) => collection.name));
  const extraCollections = [...actual.collections.keys()].filter(
    (name) => !expectedNames.has(name) && !name.startsWith('_'),
  );

  return {
    ok: missingCollections.length === 0 && missingIndexes.length === 0,
    missingCollections,
    missingIndexes,
    extraCollections,
  };
}
