import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { ProvisioningError } from './errors';
import {
  DEFAULT_DB_NAME,
  DEFAULT_MONGO_PORT,
  MONGO_SERVICE_NAME,
  PRODUCT_NAME,
  type DataLayout,
} from './paths';

/** Everything the desktop app needs to find its own database, on one machine. */
export interface DesktopConfig {
  readonly version: 1;
  readonly productName: string;
  readonly dataRoot: string;
  readonly database: {
    readonly uri: string;
    readonly name: string;
    readonly port: number;
    readonly bindIp: '127.0.0.1';
    readonly serviceName: string;
  };
  /**
   * Optional cloud services. Empty by default: a shop installs and runs with no
   * account anywhere, and turning these on is configuration, never a code path.
   */
  readonly cloud: {
    readonly atlasUri?: string;
    readonly supabaseUrl?: string;
    readonly supabaseKey?: string;
  };
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DesktopConfigOverrides {
  readonly port?: number;
  readonly dbName?: string;
  readonly serviceName?: string;
  readonly cloud?: DesktopConfig['cloud'];
  readonly now?: Date;
}

export function buildDefaultConfig(
  layout: DataLayout,
  overrides: DesktopConfigOverrides = {},
): DesktopConfig {
  const port = overrides.port ?? DEFAULT_MONGO_PORT;
  const name = overrides.dbName ?? DEFAULT_DB_NAME;
  const now = (overrides.now ?? new Date()).toISOString();
  return {
    version: 1,
    productName: PRODUCT_NAME,
    dataRoot: layout.root,
    database: {
      uri: `mongodb://127.0.0.1:${port}`,
      name,
      port,
      bindIp: '127.0.0.1',
      serviceName: overrides.serviceName ?? MONGO_SERVICE_NAME,
    },
    cloud: overrides.cloud ?? {},
    createdAt: now,
    updatedAt: now,
  };
}

/** Reads the persisted configuration, or null when the machine is not installed. */
export function readDesktopConfig(layout: DataLayout): DesktopConfig | null {
  if (!fs.existsSync(layout.configFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(layout.configFile, 'utf-8')) as DesktopConfig;
  } catch (error) {
    throw new ProvisioningError(
      'DATA_ROOT_INVALID',
      `The desktop configuration at ${layout.configFile} is not readable JSON.`,
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** Writes the configuration atomically, keeping the original creation time. */
export function writeDesktopConfig(layout: DataLayout, config: DesktopConfig): DesktopConfig {
  fs.mkdirSync(layout.configDir, { recursive: true });
  const previous = readDesktopConfig(layout);
  const merged: DesktopConfig = {
    ...config,
    createdAt: previous?.createdAt ?? config.createdAt,
    updatedAt: new Date().toISOString(),
  };
  const temporary = `${layout.configFile}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(merged, null, 2)}\n`, 'utf-8');
  fs.renameSync(temporary, layout.configFile);
  return merged;
}

export interface MasterKey {
  readonly keyHex: string;
  readonly created: boolean;
}

/**
 * The field-level encryption master key for this installation.
 *
 * It is generated once, at install time, and never regenerated: the key unlocks
 * the encrypted columns, so replacing it would make existing data unreadable.
 * It is written with owner-only permissions and is never printed.
 */
export function ensureMasterKey(layout: DataLayout): MasterKey {
  if (fs.existsSync(layout.masterKeyFile)) {
    const existing = fs.readFileSync(layout.masterKeyFile, 'utf-8').trim();
    if (!/^[0-9a-f]{192}$/i.test(existing)) {
      throw new ProvisioningError(
        'DATA_ROOT_INVALID',
        `The encryption key at ${layout.masterKeyFile} is damaged (expected 192 hex characters). Restore it from a backup before starting the app.`,
      );
    }
    return { keyHex: existing, created: false };
  }
  fs.mkdirSync(path.dirname(layout.masterKeyFile), { recursive: true });
  const keyHex = crypto.randomBytes(96).toString('hex');
  fs.writeFileSync(layout.masterKeyFile, keyHex, { encoding: 'utf-8', mode: 0o600 });
  return { keyHex, created: true };
}
