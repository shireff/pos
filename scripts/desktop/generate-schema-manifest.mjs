#!/usr/bin/env node
/**
 * Generates packages/infrastructure/desktop-provisioning/schema/expected-schema.json
 * from the migrations themselves.
 *
 * The installer needs to know, before it writes anything, which collections and
 * indexes the migrations will create: the free-space gate is computed from that
 * list, and the post-install verification compares the live database against it.
 * Deriving it from the migration code (rather than maintaining a second copy by
 * hand) is what keeps the two from drifting apart.
 *
 * The migrations are TypeScript with extensionless relative imports, so they are
 * bundled with esbuild first; the bundle is imported and run against a recording
 * stand-in for `Db` that captures createCollection/createIndex instead of
 * touching a server.
 *
 * Usage: node scripts/desktop/generate-schema-manifest.mjs [--check]
 */
import { build } from 'esbuild';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const migrationsDir = join(repoRoot, 'packages/infrastructure/mongodb/migrations');
const registryPath = join(repoRoot, 'packages/infrastructure/mongodb/src/migration-registry.ts');
const outputPath = join(
  repoRoot,
  'packages/infrastructure/desktop-provisioning/schema/expected-schema.json',
);
const checkOnly = process.argv.includes('--check');

const work = mkdtempSync(join(tmpdir(), 'sros-manifest-'));
const entry = join(work, 'entry.ts');
// The bundle lives in <work>/migrations so that a migration resolving
// `join(here, '..', 'schemas')` finds the schemas copied next to it.
const outfile = join(work, 'migrations', 'bundle.mjs');
mkdirSync(join(work, 'migrations'), { recursive: true });
cpSync(join(repoRoot, 'packages/infrastructure/mongodb/schemas'), join(work, 'schemas'), { recursive: true });

const registrySource = readFileSync(registryPath, 'utf-8');
const orderMatch = registrySource.match(/MIGRATION_ORDER[^=]*=\s*\[([\s\S]*?)\n\];/);
if (!orderMatch) throw new Error('Could not read MIGRATION_ORDER from the registry.');
const names = [...orderMatch[1].matchAll(/name:\s*'([^']+)'/g)].map((match) => match[1]);
if (names.length === 0) throw new Error('The registry listed no migrations.');

writeFileSync(
  entry,
  [
    ...names.map(
      (name, index) => `import * as m${index} from ${JSON.stringify(join(migrationsDir, `${name}.ts`))};`,
    ),
    `export const migrations = [${names.map((name, index) => `{ name: ${JSON.stringify(name)}, mod: m${index} }`).join(', ')}];`,
  ].join('\n'),
  'utf-8',
);

await build({ entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent' });
const { migrations } = await import(pathToFileURL(outfile).href);

const collections = new Map();
const state = (name) => {
  if (!collections.has(name)) collections.set(name, { name, fields: [], indexes: [] });
  return collections.get(name);
};
const fieldsOf = (validator) => Object.keys(validator?.$jsonSchema?.properties ?? {});
const db = {
  listCollections: (filter) => ({
    toArray: async () => (filter?.name ? (collections.has(filter.name) ? [{ name: filter.name, options: {} }] : []) : []),
  }),
  createCollection: async (name, options) => {
    const entryState = state(name);
    entryState.fields = fieldsOf(options?.validator);
    return { collectionName: name };
  },
  collection: (name) => ({
    createIndex: async (key, options) => {
      state(name).indexes.push({ key, options: options ?? {} });
      return 'recorded';
    },
    createIndexes: async (specs) => {
      for (const spec of specs) state(name).indexes.push({ key: spec.key, options: spec.name ? { name: spec.name } : {} });
      return [];
    },
    dropIndex: async () => undefined,
    find: () => ({
      toArray: async () => [],
      hasNext: async () => false,
      next: async () => null,
      forEach: async () => undefined,
      [Symbol.asyncIterator]: async function* empty() {
        // Recorded run: no documents exist, so the cursor is empty.
      },
    }),
    findOne: async () => null,
    drop: async () => collections.delete(name),
    updateMany: async () => ({ acknowledged: true, modifiedCount: 0 }),
    insertOne: async () => ({ acknowledged: true, insertedId: 'recorded' }),
    initializeUnorderedBulkOp: () => ({ find: () => ({ update: () => undefined }), execute: async () => ({}) }),
  }),
  dropCollection: async (name) => collections.delete(name),
  command: async () => ({ ok: 1 }),
};

for (const { name, mod } of migrations) {
  const up = mod.up ?? mod.default?.up;
  if (typeof up !== 'function') throw new Error(`Migration ${name} does not export up(db).`);
  await up(db);
}

const defaultIndexName = (key) =>
  Object.entries(key)
    .map(([field, direction]) => `${field}_${direction}`)
    .join('_');

const manifest = {
  generatedFrom: names,
  collections: [...collections.values()]
    .map((entryState) => ({
      name: entryState.name,
      fields: [...entryState.fields].sort(),
      indexes: entryState.indexes
        .map((index) => {
          const options = index.options ?? {};
          return {
            name: typeof options.name === 'string' ? options.name : defaultIndexName(index.key),
            key: index.key,
            options,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name)),
};
manifest.totals = {
  collections: manifest.collections.length,
  indexes: manifest.collections.reduce((total, entryState) => total + entryState.indexes.length, 0),
};

const serialised = `${JSON.stringify(manifest, null, 2)}\n`;
if (checkOnly) {
  const current = readFileSync(outputPath, 'utf-8');
  rmSync(work, { recursive: true, force: true });
  if (current !== serialised) {
    console.error('schema/expected-schema.json is out of date; run node scripts/desktop/generate-schema-manifest.mjs');
    process.exit(1);
  }
  console.log(`expected-schema.json is current: ${manifest.totals.collections} collections, ${manifest.totals.indexes} indexes.`);
  process.exit(0);
}

writeFileSync(outputPath, serialised, 'utf-8');
rmSync(work, { recursive: true, force: true });
console.log(`Wrote ${outputPath}: ${manifest.totals.collections} collections, ${manifest.totals.indexes} indexes.`);
