import { configureApiClient, client, buildUrl } from '@packages/ui-components';
import { removeAuthSession } from '../storage/secureStorage';
import { getLocale } from '@packages/shared-kernel';
import { resolveTenantSlug } from '../tenant';

/**
 * Android composition of the shared API client.
 *
 * Same client, same interceptors; only the API location differs from desktop.
 * The token comes from the shared in-memory session (session-token.ts), because
 * Capacitor Preferences is not a keystore and the token is never persisted.
 */
configureApiClient({
  baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001',
  timeoutMs: 15_000,
  onUnauthorized: () => removeAuthSession(),
  getLocale: () => getLocale(),
  // Every request names the tenant this install is licensed for.
  getTenantSlug: () => resolveTenantSlug(),
});

export { client, buildUrl };
