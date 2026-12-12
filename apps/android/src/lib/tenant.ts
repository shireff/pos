import { loadOfflineLicense } from './store/offline-license-store';

/**
 * Which tenant this install belongs to.
 *
 * Same rule as the desktop shell: the signed licence first, then a slug written
 * down at first run, then a build-time default. It is the slug the API resolves the
 * tenant from on every request.
 */
const STORAGE_KEY = 'smart_retail_os_tenant_slug';

function configuredSlug(): string | null {
  const value = process.env.NEXT_PUBLIC_TENANT_SLUG?.trim().toLowerCase();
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
