import { configureApiClient, client, buildUrl } from '@packages/ui-components';
import { getAuthSession, removeAuthSession } from '../storage/secureStorage';
import { getLocale } from '@packages/shared-kernel';
import { resolveTenantSlug } from '../tenant';

/**
 * Desktop composition of the shared API client.
 *
 * The client, its interceptors and its error behaviour live once in
 * @packages/ui-components/platform. This file only tells it the two things
 * that are genuinely desktop: where the API is, and how a session is read from
 * Tauri secure storage.
 */
configureApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3001',
  timeoutMs: Number(import.meta.env.VITE_API_TIMEOUT ?? '30000'),
  getAccessToken: async () => (await getAuthSession())?.token ?? null,
  onUnauthorized: () => removeAuthSession(),
  getLocale: () => getLocale(),
  // Every request names the tenant this install is licensed for.
  getTenantSlug: () => resolveTenantSlug(),
});

export { client, buildUrl };
