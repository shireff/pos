import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { ProvisioningError } from './errors';
import { layoutFor, resolveDataRoot } from './paths';

export const MIGRATIONS_DIR_ENV = 'SMART_RETAIL_MIGRATIONS_DIR';

/**
 * A path relative to this module, when the module knows where it is.
 *
 * `import.meta.url` does not exist in a CommonJS bundle, which is how the
 * installer ships this code, so every module-relative candidate is optional.
 */
export function moduleRelative(relative: string): string | undefined {
  const url = (import.meta as { url?: string }).url;
  if (!url) return undefined;
  return fileURLToPath(new URL(relative, url));
}

/** The migrations as they sit in a repository checkout. */
function repositoryMigrationsDir(): string | undefined {
  return moduleRelative('../../../mongodb/migrations');
}

/**
 * Where an installed build keeps its migrations.
 *
 * The installer lays the program out as:
 *   <install>\smart-retail-os.exe
 *   <install>\binaries\runtime\node.exe
 *   <install>\binaries\provisioner\{provision.cjs,migrations,schema,schemas}
 * so the migration folder is found from the running script (argv[1]) or from the
 * executable's own folder. The Tauri resource layout (resources\migrations) stays
 * in the list for a build that copies them there instead.
 */
function packagedMigrationsDirs(): string[] {
  const dirs: string[] = [];
  const scriptPath = process.argv[1];
  if (scriptPath) {
    const scriptDir = path.dirname(scriptPath);
    dirs.push(path.join(scriptDir, 'migrations'), scriptDir);
  }
  const executableDir = process.execPath ? path.dirname(process.execPath) : undefined;
  if (executableDir) {
    dirs.push(
      path.join(executableDir, 'binaries', 'provisioner', 'migrations'),
      path.join(executableDir, '..', 'provisioner', 'migrations'),
      path.join(executableDir, 'resources', 'migrations'),
      path.join(executableDir, 'migrations'),
      path.join(executableDir, 'app', 'migrations'),
    );
  }
  return dirs;
}

function looksLikeMigrations(dir: string): boolean {
  try {
    return fs
      .readdirSync(dir)
      .some((file) => /^\d+.*\.(ts|mjs|js)$/.test(file) && !file.includes('.test.'));
  } catch {
    return false;
  }
}

/**
 * Where the migration files are.
 *
 * The packaged location is tried before the repository path: an installed app
 * has no source tree, and resolving from __dirname silently pointed at a folder
 * that does not exist in the bundle, so a fresh install applied no migrations at
 * all. The repository path stays as the development fallback.
 */
export function resolveMigrationsDir(explicit?: string): string {
  const candidates = [
    explicit,
    process.env[MIGRATIONS_DIR_ENV],
    ...packagedMigrationsDirs(),
    repositoryMigrationsDir(),
    // A bundled build moves import.meta.url, so also try the working directory.
    path.resolve(process.cwd(), 'packages/infrastructure/mongodb/migrations'),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    if (looksLikeMigrations(candidate)) return path.resolve(candidate);
  }

  throw new ProvisioningError(
    'MIGRATIONS_FAILED',
    `The database migrations were not found. Looked in: ${candidates.join(', ')}. The installation package is incomplete; reinstall it.`,
  );
}

/** The shipped print layouts as they sit in a repository checkout. */
function repositoryPrintTemplatesDir(): string | undefined {
  return moduleRelative('../../../domain/printing/templates');
}

/** The print layouts as an installed desktop build ships them. */
function packagedPrintTemplatesDirs(): string[] {
  const executableDir = process.execPath ? path.dirname(process.execPath) : undefined;
  if (!executableDir) return [];
  return [
    path.join(executableDir, 'resources', 'templates'),
    path.join(executableDir, 'templates'),
    path.join(executableDir, 'app', 'templates'),
  ];
}

/**
 * Where the shipped print layouts are, if they travel as files.
 *
 * Optional by design: the provisioner can generate the same layouts from the
 * model it is bundled with, so an install with no resource folder still gets
 * them. A payload copy wins when it exists, because that is the copy the release
 * was built with.
 */
export function resolvePrintTemplatesDir(): string | undefined {
  const candidates = [...packagedPrintTemplatesDirs(), repositoryPrintTemplatesDir()].filter(
    (candidate): candidate is string => Boolean(candidate),
  );
  for (const candidate of candidates) {
    try {
      if (fs.readdirSync(candidate).some((file) => file.endsWith('.print-template.xml'))) {
        return path.resolve(candidate);
      }
    } catch {
      // not there; try the next candidate
    }
  }
  return undefined;
}

/**
 * Where encrypted backups are written.
 *
 * Inside the product folder, not %APPDATA%: the shop's data is one folder that
 * can be backed up, moved to a new machine or handed to support as a unit.
 */
export function resolveBackupDir(root: string = resolveDataRoot()): string {
  const layout = layoutFor(root);
  fs.mkdirSync(layout.backupDir, { recursive: true });
  return layout.backupDir;
}
