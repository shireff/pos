import { loadOfflineLicense } from './licensing/offline-license-store';

/**
 * Which tenant this install belongs to.
 *
 * A desktop install is licensed for one client, and that client's slug is what the
 * API resolves the tenant from — the same identifier the web link uses. The order
 * is deliberate:
 *
 *  1. the signed licence on the device, because that is the authoritative record
 *     of what this install was sold;
 *  2. a slug stored at first run, for an install that has not fetched its licence
 *     yet (the person was given the client's link and it was written down here);
 *  3. a build-time default, for a single-client build.
 *
 * Nothing here trusts a value typed into a request: this is the source the API
 * client attaches to every call.
 */
const STORAGE_KEY = 'smart_retail_os_tenant_slug';

function configuredSlug(): string | null {
  const env = (import.meta as unknown as { env?: Record<string, string> }).env;
  const value = env?.VITE_TENANT_SLUG?.trim().toLowerCase();
  return value && value.length > 0 ? value : null;
}

export function storeTenantSlug(slug: string): void {
  if (typeof window === 'undefined') return;
  const normalized = slug.trim().toLowerCase();
  if (normalized.length === 0) return;
  window.localStorage.setItem(STORAGE_KEY, normalized);
}

export function resolveTenantSlug(): string | null {
  const fromLicence = loadOfflineLicense()?.payload?.tenantSlug?.trim().toLowerCase();
  if (fromLicence) return fromLicence;

  if (typeof window !== 'undefined') {
    const stored = window.localStorage.getItem(STORAGE_KEY)?.trim().toLowerCase();
    if (stored) return stored;
  }

  return configuredSlug();
}
