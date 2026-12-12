#!/usr/bin/env node
/**
 * Runs a TypeScript entry point of the provisioning package.
 *
 * The package is ESM with extensionless relative imports, which Node's loader
 * cannot resolve on its own and ts-node's ESM mode does not fix. esbuild bundles
 * the entry (with its imports resolved) into a temporary file and Node runs that,
 * so `npm run provision` and `npm run verify:offline` work from a checkout. The
 * installed app runs a prebuilt bundle, not this script.
 *
 * Usage: node scripts/desktop/ts-run.mjs <entry.ts> [args...]
 */
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const entry = process.argv[2];
if (!entry) {
  console.error('usage: node scripts/desktop/ts-run.mjs <entry.ts> [args...]');
  process.exit(2);
}

// The bundle must live inside the repository so Node resolves the hoisted
// node_modules (mongodb, esbuild output helpers) exactly as it does for source.
mkdirSync(join(repoRoot, 'node_modules', '.cache'), { recursive: true });
const work = mkdtempSync(join(repoRoot, 'node_modules', '.cache', 'sros-ts-run-'));
const outfile = join(work, 'entry.mjs');
try {
  await build({
    entryPoints: [resolve(repoRoot, entry)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    logLevel: 'error',
    external: ['mongodb', 'mongodb-client-encryption'],
  });
  // The migrations are imported at runtime by URL, which bypasses the bundle and
  // hits the same extensionless/directory-import problem. Compile them the way an
  // installed build ships them (plain ESM files) and point the provisioner at them.
  const migrationsOut = join(work, 'migrations');
  mkdirSync(migrationsOut, { recursive: true });
  const migrationsDir = resolve(repoRoot, 'packages/infrastructure/mongodb/migrations');
  const migrationFiles = readdirSync(migrationsDir).filter(
    (file) => /^\d+.*\.ts$/.test(file) && !file.includes('.test.'),
  );
  await build({
    entryPoints: migrationFiles.map((file) => join(migrationsDir, file)),
    outdir: migrationsOut,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    logLevel: 'error',
    external: ['mongodb', 'mongodb-client-encryption'],
  });
  if (readdirSync(migrationsOut).length === 0) console.error('[ts-run] warning: no migrations were compiled');
  process.env.SMART_RETAIL_MIGRATIONS_DIR = migrationsOut;
  process.env.SMART_RETAIL_SCHEMA_MANIFEST = resolve(
    repoRoot,
    'packages/infrastructure/desktop-provisioning/schema/expected-schema.json',
  );

  process.argv = [process.argv[0], outfile, ...process.argv.slice(3)];
  await import(pathToFileURL(outfile).href);
} finally {
  rmSync(work, { recursive: true, force: true });
}
