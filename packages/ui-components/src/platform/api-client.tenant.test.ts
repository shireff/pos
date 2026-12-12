import { describe, expect, it, beforeEach } from 'vitest';
import { TENANT_HEADER, configureApiClient, tenantHeaderValue } from './api-client';

/**
 * The client names its tenant on every request.
 *
 * The API resolves the tenant from the link (web) or from this header (desktop and
 * offline installs), and refuses a token minted for a different one. A client that
 * never sends it can therefore not sign in at all, which is why this is tested here
 * rather than left to the screens.
 */
describe('tenant header', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: '' });
  });

  it('is sent when the install knows its tenant', async () => {
    configureApiClient({ baseUrl: '', getTenantSlug: () => 'abu-tarek' });
    expect(await tenantHeaderValue()).toBe('abu-tarek');
  });

  it('reads the slug asynchronously, because it comes from device storage', async () => {
    configureApiClient({ baseUrl: '', getTenantSlug: async () => 'abu-tarek' });
    expect(await tenantHeaderValue()).toBe('abu-tarek');
  });

  it('is omitted when the install has no tenant yet', async () => {
    configureApiClient({ baseUrl: '', getTenantSlug: () => null });
    expect(await tenantHeaderValue()).toBeNull();
  });

  it('treats a blank slug as no tenant rather than sending an empty header', async () => {
    configureApiClient({ baseUrl: '', getTenantSlug: () => '   ' });
    expect(await tenantHeaderValue()).toBeNull();
  });

  it('uses one header name everywhere', () => {
    expect(TENANT_HEADER).toBe('X-Tenant-Slug');
  });
});
