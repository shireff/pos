import { configureApiClient, client, buildUrl } from '@packages/ui-components';
import { getAuthSession, removeAuthSession } from '../storage/secureStorage';
import { getLocale } from '@packages/shared-kernel';
import { resolveTenantSlug } from '../tenant';

/**
 * Android composition of the shared API client.
 *
 * Same client, same interceptors; only the API location and the Capacitor
 * Preferences session read differ from desktop.
 */
configureApiClient({
  baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001',
  timeoutMs: 15_000,
  getAccessToken: async () => (await getAuthSession())?.accessToken ?? null,
  onUnauthorized: () => removeAuthSession(),
  getLocale: () => getLocale(),
  // Every request names the tenant this install is licensed for.
  getTenantSlug: () => resolveTenantSlug(),
});

export { client, buildUrl };
