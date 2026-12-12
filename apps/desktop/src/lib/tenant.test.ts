import { describe, expect, it, beforeEach, vi } from 'vitest';

const licence = vi.hoisted(() => ({ file: null as unknown }));

vi.mock('./licensing/offline-license-store', () => ({
  loadOfflineLicense: () => licence.file,
}));

const { resolveTenantSlug, storeTenantSlug } = await import('./tenant');

// The shell runs in a WebView; these tests run in Node, so the one browser API the
// module uses is provided here rather than mocking the module under test.
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
  },
};

/**
 * Which tenant a desktop install is. The signed licence wins, because that is what
 * the install was sold; a slug written down at first run covers an install that has
 * not fetched its licence yet.
 */
describe('desktop tenant slug', () => {
  beforeEach(() => {
    licence.file = null;
    store.clear();
  });

  it('reads the slug the licence was issued for', () => {
    licence.file = { payload: { tenantSlug: 'abu-tarek' } };
    expect(resolveTenantSlug()).toBe('abu-tarek');
  });

  it('falls back to the slug written down at first run', () => {
    storeTenantSlug('  Other-Client ');
    expect(resolveTenantSlug()).toBe('other-client');
  });

  it('prefers the licence over the stored slug', () => {
    storeTenantSlug('stale-client');
    licence.file = { payload: { tenantSlug: 'abu-tarek' } };
    expect(resolveTenantSlug()).toBe('abu-tarek');
  });

  it('returns null when the install has no tenant at all', () => {
    expect(resolveTenantSlug()).toBeNull();
  });
});
