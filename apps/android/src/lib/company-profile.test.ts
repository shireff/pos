import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The phone's own copy of the company row.
 *
 * Three outcomes, and they must stay three: a row, a fresh install, and a store
 * that cannot be read. Collapsing the last two would open a shop on default
 * currency and default language while its own row exists but is damaged, which is
 * the one thing the shared contract forbids.
 */
const STORAGE_KEY = 'pos.company_row';

function installBrowserStorage(seed?: Record<string, string>): Map<string, string> {
  const store = new Map<string, string>(Object.entries(seed ?? {}));
  (globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  (globalThis as unknown as { window: unknown }).window = {};
  return store;
}

function unreadableBrowserStorage(): void {
  (globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: () => {
      throw new Error('storage unavailable');
    },
    setItem: () => {
      throw new Error('storage unavailable');
    },
    removeItem: () => {
      throw new Error('storage unavailable');
    },
  };
  (globalThis as unknown as { window: unknown }).window = {};
}

async function load() {
  vi.resetModules();
  vi.doUnmock('@capacitor/preferences');
  return import('./company-profile');
}

describe('the cached company row', () => {
  afterEach(() => {
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
    delete (globalThis as unknown as { window?: unknown }).window;
    vi.doUnmock('@capacitor/preferences');
    vi.resetModules();
  });

  it('reads back the row it wrote, in the shape the shared contract parses', async () => {
    const store = installBrowserStorage();
    const module = await load();

    await module.rememberCompanyRow({
      companyId: 'company-7',
      currencyCode: 'SAR',
      locale: 'en',
      timezone: 'Asia/Riyadh',
      enabledTenderTypes: ['cash', 'card'],
    });

    const row = await module.readLocalCompanyRow();
    expect(row).toEqual({
      _id: 'company-7',
      default_currency: 'SAR',
      default_language: 'en',
      timezone: 'Asia/Riyadh',
      enabled_tender_types: ['cash', 'card'],
    });
    // The shared reader is what parses this; it must find snake_case on the wire.
    expect(JSON.parse(store.get(STORAGE_KEY) ?? '{}')).toHaveProperty('default_currency', 'SAR');
  });

  it('is empty, not broken, on a fresh install', async () => {
    installBrowserStorage();
    const module = await load();

    await expect(module.readLocalCompanyRow()).resolves.toBeNull();
  });

  it('is unreadable, not empty, when the store throws', async () => {
    unreadableBrowserStorage();
    const module = await load();

    await expect(module.readLocalCompanyRow()).rejects.toThrow();
  });

  it('is unreadable, not empty, when the stored value will not parse', async () => {
    installBrowserStorage({ [STORAGE_KEY]: '{not json' });
    const module = await load();

    await expect(module.readLocalCompanyRow()).rejects.toThrow();
  });

  it('is unreadable when the stored value is not a company row', async () => {
    installBrowserStorage({ [STORAGE_KEY]: JSON.stringify({ name: 'a shop with no currency' }) });
    const module = await load();

    await expect(module.readLocalCompanyRow()).rejects.toThrow();
  });

  it('reads the row from Capacitor Preferences when the device has the plugin', async () => {
    installBrowserStorage();
    const stored = new Map<string, string>();
    vi.resetModules();
    vi.doMock('@capacitor/preferences', () => ({
      Preferences: {
        get: vi.fn(async ({ key }: { key: string }) => ({ value: stored.get(key) ?? null })),
        set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
          stored.set(key, value);
        }),
        remove: vi.fn(async ({ key }: { key: string }) => {
          stored.delete(key);
        }),
      },
    }));
    const module = await import('./company-profile');

    await module.rememberCompanyRow({
      companyId: 'company-9',
      currencyCode: 'EGP',
      locale: 'ar',
      timezone: 'Africa/Cairo',
      enabledTenderTypes: ['cash', 'card'],
    });

    expect(stored.get(STORAGE_KEY)).toContain('company-9');
    const row = await module.readLocalCompanyRow();
    expect(row?.default_currency).toBe('EGP');
    expect(row?.default_language).toBe('ar');
  });

  it('forgets the row on a signed-out device', async () => {
    installBrowserStorage();
    const module = await load();

    await module.rememberCompanyRow({
      companyId: 'company-7',
      currencyCode: 'SAR',
      locale: 'ar',
      timezone: 'Asia/Riyadh',
      enabledTenderTypes: ['cash', 'card'],
    });
    await module.forgetCompanyRow();

    await expect(module.readLocalCompanyRow()).resolves.toBeNull();
  });
});
