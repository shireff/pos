import * as fs from 'fs';
import * as path from 'path';
import { Db } from 'mongodb';
import { fileURLToPath, pathToFileURL } from 'url';
import { orderMigrations } from './migration-registry';

const MIGRATIONS_COLLECTION = '_migrations';

interface MigrationEntry {
  name: string;
  appliedAt: Date;
}

interface MigrationModule {
  up: (db: Db) => Promise<void>;
  down: (db: Db) => Promise<void>;
}

interface Migration extends MigrationModule {
  name: string;
}

/**
 * MigrationRunner applies versioned, idempotent migrations to MongoDB.
 * Tracks applied migrations in the `_migrations` collection.
 *
 * Migration files must export `up(db: Db)` and `down(db: Db)` functions.
 *
 * Uses dynamic import() instead of require() so it works correctly in ESM
 * packages ("type": "module") where require() of .ts/.js ES modules fails.
 */
export class MigrationRunner {
  private readonly db: Db;
  private readonly migrationsDir: string;

  public constructor(db: Db, migrationsDir?: string) {
    this.db = db;
    this.migrationsDir = migrationsDir ?? MigrationRunner.defaultMigrationsDir();
  }

  /**
   * The migrations shipped next to this module.
   *
   * `import.meta.url` does not exist when this code is bundled to CommonJS,
   * which is how the installer ships it; an explicit directory is always passed
   * there, so the fallback is only reached in a plain source checkout.
   */
  private static defaultMigrationsDir(): string {
    const url = (import.meta as { url?: string }).url;
    if (url) return path.resolve(path.dirname(fileURLToPath(url)), '..', 'migrations');
    return path.resolve(process.cwd(), 'migrations');
  }

  /**
   * Runs all pending migrations in alphabetical (numbered) order.
   * Safe to run multiple times — idempotent.
   */
  public async up(): Promise<void> {
    const applied = await this.getAppliedMigrations();
    const available = await this.loadAvailableMigrations();

    for (const migration of available) {
      if (!applied.includes(migration.name)) {
        console.log(`  applying migration: ${migration.name}`);
        await migration.up(this.db);
        await this.recordMigration(migration.name);
        console.log(`  ✓ ${migration.name}`);
      } else {
        console.log(`  skipping (already applied): ${migration.name}`);
      }
    }
  }

  /**
   * Rolls back the last applied migration.
   */
  public async down(): Promise<void> {
    const applied = await this.getAppliedMigrations();
    if (applied.length === 0) {
      console.log('  nothing to roll back');
      return;
    }

    const lastMigrationName = applied[applied.length - 1];
    const available = await this.loadAvailableMigrations();
    const migration = available.find((m) => m.name === lastMigrationName);

    if (!migration) {
      throw new Error(`Migration not found for rollback: ${lastMigrationName}`);
    }

    console.log(`  rolling back: ${lastMigrationName}`);
    await migration.down(this.db);
    await this.removeMigrationRecord(lastMigrationName);
    console.log(`  ✓ rolled back ${lastMigrationName}`);
  }

  private async getAppliedMigrations(): Promise<string[]> {
    const coll = this.db.collection<MigrationEntry>(MIGRATIONS_COLLECTION);
    const entries = await coll.find({}).sort({ appliedAt: 1 }).toArray();
    return entries.map((e) => e.name);
  }

  private async recordMigration(name: string): Promise<void> {
    const coll = this.db.collection<MigrationEntry>(MIGRATIONS_COLLECTION);
    await coll.insertOne({ name, appliedAt: new Date() });
  }

  private async removeMigrationRecord(name: string): Promise<void> {
    const coll = this.db.collection<MigrationEntry>(MIGRATIONS_COLLECTION);
    await coll.deleteOne({ name });
  }

  /**
   * Loads all migration files from migrationsDir using dynamic import() so
   * ES module files (in a "type":"module" package) load correctly.
   * Files are ordered by MIGRATION_ORDER in ./migration-registry, which is the
   * explicit version of the alphabetical order this used to rely on. Anything
   * unregistered runs after the registered entries.
   */
  private async loadAvailableMigrations(): Promise<Migration[]> {
    if (!fs.existsSync(this.migrationsDir)) return [];

    const names = orderMigrations(
      fs
        .readdirSync(this.migrationsDir)
        // A migration directory also holds its own tests. Importing one as a
        // migration used to hand the runner a module with no `up`, which threw
        // on every run that reached it; skip them the same way the registry
        // test does.
        .filter((f) => !f.includes('.test.') && !f.includes('.spec.') && !f.endsWith('.d.ts'))
        .map((f) => f.replace(/\.[cm]?[jt]s$/, ''))
        .filter((name, index, all) => all.indexOf(name) === index),
    );

    const migrations: Migration[] = [];

    for (const name of names) {
      // A packaged desktop build ships compiled migrations, so the extension on
      // disk is not always `.ts`. Resolve what is actually there instead of
      // assuming the source layout.
      const filePath = this.resolveMigrationFile(name);
      if (!filePath) {
        throw new Error(
          `Migration "${name}" is registered but no file was found for it in ${this.migrationsDir}`,
        );
      }
      // pathToFileURL ensures the path is a valid file:// URL on Windows
      // (backslashes in require() paths cause issues in ESM loaders).
      const fileUrl = pathToFileURL(filePath).href;
      const imported = (await import(fileUrl)) as MigrationModule & {
        default?: Partial<MigrationModule>;
      };
      const up = imported.up ?? imported.default?.up;
      const down = imported.down ?? imported.default?.down;
      if (typeof up !== 'function' || typeof down !== 'function') {
        throw new Error(
          `Migration "${name}" does not export up(db) and down(db) functions (${filePath})`,
        );
      }
      migrations.push({ name, up, down });
    }

    return migrations;
  }

  /** The file on disk for a migration name, in the order the loader prefers it. */
  private resolveMigrationFile(name: string): string | null {
    for (const extension of ['.ts', '.mjs', '.js', '.cjs']) {
      const candidate = path.join(this.migrationsDir, `${name}${extension}`);
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }
}
