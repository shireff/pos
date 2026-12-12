import type { DesktopConfig } from './config';

export interface RuntimeEnvironment {
  /** Always present: the local instance is authoritative. */
  readonly local: Record<string, string>;
  /** Empty unless cloud services were configured. */
  readonly cloud: Record<string, string>;
  readonly cloudEnabled: boolean;
  readonly reason: string;
}

/**
 * Turns the persisted configuration into process environment for the app.
 *
 * The local database is always configured. Atlas and Supabase are added only
 * when the operator filled them in, so enabling them is configuration: no code
 * path changes, and with them absent the desktop never tries to reach a network.
 */
export function resolveRuntimeEnvironment(
  config: DesktopConfig,
  masterKeyHex?: string,
): RuntimeEnvironment {
  const local: Record<string, string> = {
    MONGODB_URI: config.database.uri,
    MONGODB_DB_NAME: config.database.name,
  };
  if (masterKeyHex) local.DB_MASTER_KEY = masterKeyHex;

  const cloud: Record<string, string> = {};
  if (config.cloud.atlasUri) cloud.CLOUD_MONGODB_URI = config.cloud.atlasUri;
  if (config.cloud.supabaseUrl) cloud.SUPABASE_URL = config.cloud.supabaseUrl;
  if (config.cloud.supabaseKey) cloud.SUPABASE_KEY = config.cloud.supabaseKey;

  const cloudEnabled = Object.keys(cloud).length > 0;
  return {
    local,
    cloud,
    cloudEnabled,
    reason: cloudEnabled
      ? `Cloud services configured: ${Object.keys(cloud).join(', ')}. The local database stays authoritative.`
      : 'No cloud services configured. The app runs entirely on this machine.',
  };
}
