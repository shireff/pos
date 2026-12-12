import { DEFAULT_DATABASE_NAME } from '@packages/infrastructure-mongodb/src/database-name';
import * as os from 'os';
import * as path from 'path';
import { ProvisioningError } from './errors';

/**
 * Where a Smart Retail OS installation keeps its data.
 *
 * This file is the single place the default location is defined. The installer,
 * the provisioning CLI and the desktop bootstrap all read it from here, so a
 * future variant that must live somewhere else changes one constant (or sets
 * SMART_RETAIL_DATA_ROOT) and nothing else branches on the path.
 */
export const PRODUCT_NAME = 'Smart Retail OS';
export const PRODUCT_FOLDER = 'SmartRetailOS';
export const DEFAULT_DATA_ROOT = 'C:\\SmartRetailOS';
export const DATA_ROOT_ENV = 'SMART_RETAIL_DATA_ROOT';
export const MONGOD_BIN_ENV = 'SMART_RETAIL_MONGOD_BIN';
export const CONFIG_FILE_NAME = 'desktop.json';
export const STATE_FILE_NAME = 'provisioning-state.json';
export const MASTER_KEY_FILE_NAME = 'master.key';
/**
 * The signed license the shop runs under, placed in the data folder at install
 * time so an installation with no internet can sell from its first day.
 */
export const LICENSE_FILE_NAME = 'license.json';
export const DEFAULT_MONGO_PORT = 27017;
export const DEFAULT_DB_NAME = DEFAULT_DATABASE_NAME;
export const MONGO_SERVICE_NAME = 'SmartRetailOS-MongoDB';
export const MONGO_SERVICE_DISPLAY_NAME = 'Smart Retail OS Database';

export interface DataLayout {
  /** The product folder, e.g. C:\SmartRetailOS */
  readonly root: string;
  /** mongod --dbpath: the database files themselves. */
  readonly dataDir: string;
  readonly logDir: string;
  readonly backupDir: string;
  readonly configDir: string;
  readonly configFile: string;
  readonly stateFile: string;
  readonly mongodConfigFile: string;
  readonly mongodLogFile: string;
  readonly mongodPidFile: string;
  readonly masterKeyFile: string;
  readonly licenseFile: string;
  /**
   * The print layouts the shop may edit, next to the data rather than inside it:
   * a file a person opens in a text editor belongs somewhere they can find, and
   * it is copied with the data folder when the shop moves machine.
   */
  readonly templatesDir: string;
}

/**
 * The data root for this machine.
 *
 * Windows uses C:\SmartRetailOS, which is what the product ships with. Other
 * platforms fall back to a folder in the user's home so the same code can be
 * exercised in development and CI; that is a platform default, not a second
 * install location for Windows.
 */
export function resolveDataRoot(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const configured = env[DATA_ROOT_ENV]?.trim();
  if (configured) return path.resolve(configured);
  if (platform === 'win32') return DEFAULT_DATA_ROOT;
  return path.join(os.homedir(), PRODUCT_FOLDER);
}

/** The directory layout under a data root. Pure: touches no disk. */
export function layoutFor(root: string): DataLayout {
  const resolved = path.resolve(root);
  const configDir = path.join(resolved, 'config');
  return {
    root: resolved,
    dataDir: path.join(resolved, 'data'),
    logDir: path.join(resolved, 'logs'),
    backupDir: path.join(resolved, 'backups'),
    configDir,
    configFile: path.join(configDir, CONFIG_FILE_NAME),
    stateFile: path.join(configDir, STATE_FILE_NAME),
    mongodConfigFile: path.join(configDir, 'mongod.cfg'),
    mongodLogFile: path.join(resolved, 'logs', 'mongod.log'),
    mongodPidFile: path.join(resolved, 'logs', 'mongod.pid'),
    masterKeyFile: path.join(configDir, MASTER_KEY_FILE_NAME),
    licenseFile: path.join(resolved, LICENSE_FILE_NAME),
    templatesDir: path.join(resolved, 'templates'),
  };
}

/**
 * Rejects a data root that cannot be a product folder: a relative path, or a
 * drive/filesystem root. Installing the shop's database at C:\ itself puts a
 * database next to the operating system, which nobody chose.
 */
export function assertDataRootPath(root: string): void {
  if (!root || !root.trim()) {
    throw new ProvisioningError('DATA_ROOT_INVALID', 'The data folder path is empty.');
  }
  if (!path.isAbsolute(root)) {
    throw new ProvisioningError(
      'DATA_ROOT_INVALID',
      `The data folder path "${root}" is not an absolute path.`,
    );
  }
  const parsed = path.parse(path.resolve(root));
  if (path.resolve(root) === parsed.root) {
    throw new ProvisioningError(
      'DATA_ROOT_INVALID',
      `The data folder cannot be a drive root (${parsed.root}). Choose a product folder such as ${DEFAULT_DATA_ROOT}.`,
    );
  }
}

/** Human-readable size for installer messages. */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = value >= 10 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
}
