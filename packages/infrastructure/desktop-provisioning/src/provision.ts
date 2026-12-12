import * as fs from 'fs';
import { MongoClient } from 'mongodb';
import { MigrationRunner } from '@packages/infrastructure-mongodb/src/migration-runner';
import { MIGRATION_ORDER } from '@packages/infrastructure-mongodb/src/migration-registry';
import { buildDefaultConfig, ensureMasterKey, readDesktopConfig, writeDesktopConfig, type DesktopConfig } from './config';
import { resolveRuntimeEnvironment } from './cloud-config';
import { ProvisioningError } from './errors';
import { estimateFootprint, ONE_YEAR_SINGLE_BRANCH_PROFILE, type DataProfile } from './footprint';
import { resolveMongodPath, startInstance, type InstanceMode } from './instance';
import { resolveMigrationsDir, resolvePrintTemplatesDir } from './runtime-paths';
import { assertDataRootPath, layoutFor, resolveDataRoot } from './paths';
import { installLicenseFile } from './license-file';
import { runPreflight, type PreflightResult } from './preflight';
import { describePrintTemplateInstall, installPrintTemplates } from './print-templates';
import {
  buildExpectedSchema,
  compareSchema,
  loadExpectedSchema,
  readActualSchema,
  schemaFingerprint,
} from './schema-manifest';

export interface ProvisionOptions {
  readonly root?: string;
  readonly mongodPath?: string;
  readonly port?: number;
  readonly dbName?: string;
  readonly mode?: InstanceMode;
  readonly cacheSizeGB?: number;
  readonly requiredBytes?: number;
  readonly profile?: DataProfile;
  readonly migrationsDir?: string;
  readonly dryRun?: boolean;
  /** A signed licence file supplied with the installer. Optional. */
  readonly replaceLicense?: boolean;
  readonly now?: Date;
  readonly log?: (line: string) => void;
  /**
   * The signed license the installer was given. Verified with the public key
   * before it is written, so an installation with no internet can sell from its
   * first day and a tampered file never lands in the data folder.
   */
  readonly license?: {
    readonly path: string;
    readonly publicKey: string;
    readonly keyId: string;
    readonly companyId?: string;
  };
}

export interface ProvisionStep {
  readonly id: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface ProvisionResult {
  readonly ok: boolean;
  readonly dataRoot: string;
  readonly steps: ProvisionStep[];
  readonly preflight: PreflightResult;
  readonly footprint: ReturnType<typeof estimateFootprint>;
  readonly schema: { readonly collections: number; readonly indexes: number; readonly fingerprint: string };
  readonly config: DesktopConfig;
  readonly runtime: ReturnType<typeof resolveRuntimeEnvironment>;
}

/**
 * Provisions one machine: instance, database, every collection and index the
 * migrations declare, the encryption key and the configuration file.
 *
 * Nothing is written until the pre-flight gate passes. Running it again on an
 * installed machine is the upgrade path: migrations are idempotent, the key is
 * reused, and the data is never dropped.
 */
export async function provisionLocalInstance(options: ProvisionOptions = {}): Promise<ProvisionResult> {
  const log = options.log ?? (() => undefined);
  const steps: ProvisionStep[] = [];
  const step = (id: string, detail: string): void => {
    steps.push({ id, ok: true, detail });
    log(`  ${id}: ${detail}`);
  };

  const root = options.root ?? resolveDataRoot();
  assertDataRootPath(root);
  const layout = layoutFor(root);
  const existing = readDesktopConfig(layout);
  const config = buildDefaultConfig(layout, {
    port: options.port ?? existing?.database.port,
    dbName: options.dbName ?? existing?.database.name,
    serviceName: existing?.database.serviceName,
    cloud: existing?.cloud,
    now: options.now,
  });
  step('layout', `Data folder ${layout.root}`);

  const expected = loadExpectedSchema();
  const footprint = estimateFootprint(expected, options.profile ?? ONE_YEAR_SINGLE_BRANCH_PROFILE);
  const requiredBytes = options.requiredBytes ?? footprint.requiredBytes;

  const preflight = await runPreflight({
    root: layout.root,
    requiredBytes,
    requiredReason: footprint.explanation,
  });
  if (!preflight.ok) {
    throw new ProvisioningError('PREFLIGHT_FAILED', preflight.message);
  }
  step('preflight', preflight.message);

  if (options.dryRun) {
    return {
      ok: true,
      dataRoot: layout.root,
      steps,
      preflight,
      footprint,
      schema: {
        collections: expected.totals.collections,
        indexes: expected.totals.indexes,
        fingerprint: schemaFingerprint(expected),
      },
      config,
      runtime: resolveRuntimeEnvironment(config),
    };
  }

  for (const dir of [
    layout.root,
    layout.dataDir,
    layout.logDir,
    layout.backupDir,
    layout.configDir,
    layout.templatesDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  step('directories', `Created ${layout.root} with data, logs, backups, config and templates folders.`);

  // The print layouts are files the shop may edit, so they are installed as files
  // and never replaced once edited: an upgrade keeps the shop's invoice.
  const templates = installPrintTemplates({
    layout,
    sourceDir: resolvePrintTemplatesDir(),
    now: options.now,
  });
  step('print-templates', describePrintTemplateInstall(templates));

  if (options.license) {
    const installed = await installLicenseFile(options.license.path, {
      layout,
      publicKey: options.license.publicKey,
      keyId: options.license.keyId,
      companyId: options.license.companyId,
      asOf: options.now,
    });
    step(
      'license',
      `Installed the signed license ${installed.check.licenseNumber ?? ''} (${installed.check.licenseName ?? 'unnamed'}), valid to ${installed.check.validTo ?? 'unknown'}.`,
    );
  }

  const written = writeDesktopConfig(layout, config);
  const masterKey = ensureMasterKey(layout);
  step(
    'configuration',
    `Wrote ${layout.configFile} and ${masterKey.created ? 'generated' : 'reused'} the encryption key.`,
  );

  const mongodPath = resolveMongodPath(options.mongodPath);
  const mode = options.mode ?? 'process';
  const instance = await startInstance({
    layout,
    config: written,
    mongodPath,
    mode,
    cacheSizeGB: options.cacheSizeGB,
  });
  step(
    'instance',
    mode === 'service'
      ? `Database service ${written.database.serviceName} is running on 127.0.0.1:${written.database.port}.`
      : `Database instance running on 127.0.0.1:${written.database.port} (pid ${instance.pid ?? 'unknown'}).`,
  );

  const client = new MongoClient(written.database.uri, { serverSelectionTimeoutMS: 5_000 });
  await client.connect();
  try {
    const db = client.db(written.database.name);
    const migrationsDir = options.migrationsDir ?? resolveMigrationsDir();
    const runner = new MigrationRunner(db, migrationsDir);
    await runner.up();
    const applied = await db.collection<{ name: string }>('_migrations').find({}).toArray();
    if (applied.length === 0) {
      // The runner returns quietly when the directory is missing; an install
      // that applied nothing would leave an empty database behind a success.
      throw new ProvisioningError(
        'MIGRATIONS_FAILED',
        `No migrations were applied from ${migrationsDir}; the database would be empty.`,
      );
    }
    step('migrations', `Applied ${applied.length} migrations in registry order from ${migrationsDir}.`);

    const actual = await readActualSchema(db);
    const comparison = compareSchema(expected, actual);
    if (!comparison.ok) {
      throw new ProvisioningError(
        'SCHEMA_MISMATCH',
        `The provisioned database does not match the schema the migrations declare: ${[
          ...comparison.missingCollections.map((name) => `missing collection ${name}`),
          ...comparison.missingIndexes.map((entry) => `missing index ${entry.collection}.${entry.index}`),
        ].join(', ')}`,
      );
    }
    step(
      'schema',
      `Verified ${actual.collections.size} collections and ${expected.totals.indexes} indexes against the migrations.`,
    );

    const state = {
      productName: written.productName,
      dataRoot: layout.root,
      database: written.database,
      schemaFingerprint: schemaFingerprint(expected),
      collections: expected.totals.collections,
      indexes: expected.totals.indexes,
      migrations: applied.map((entry) => entry.name),
      registry: MIGRATION_ORDER.map((entry) => entry.name),
      provisionedAt: (options.now ?? new Date()).toISOString(),
    };
    fs.writeFileSync(layout.stateFile, `${JSON.stringify(state, null, 2)}\n`, 'utf-8');
    step('state', `Wrote ${layout.stateFile}.`);
  } finally {
    await client.close();
  }


  const runtime = resolveRuntimeEnvironment(written, masterKey.keyHex);
  step('runtime', runtime.reason);

  return {
    ok: true,
    dataRoot: layout.root,
    steps,
    preflight,
    footprint,
    schema: {
      collections: expected.totals.collections,
      indexes: expected.totals.indexes,
      fingerprint: schemaFingerprint(expected),
    },
    config: written,
    runtime,
  };
}

export { buildExpectedSchema };
