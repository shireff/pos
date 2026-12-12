/**
 * Phase 20 — Security audit: the access token is never written to plaintext
 * persistent storage on Android.
 *
 * Rule under test (docs/Security.md §2.3):
 *   "Access tokens ... are never persisted to disk in plaintext on the client —
 *    held in memory / secure storage APIs (Android Keystore, Tauri's OS
 *    credential store) only."
 *
 * Capacitor Preferences is not the Keystore: on Android it stores values in
 * plain SharedPreferences XML. This test therefore asserts that the raw JWT is
 * not handed to Preferences either, and that the localStorage fallback is not
 * used to carry it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const ACCESS_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ1LTEifQ.c2lnbmF0dXJl';

const SESSION = {
  accessToken: ACCESS_TOKEN,
  currentUser: {
    id: 'user-1',
    name: 'Owner',
    email: 'owner@example.test',
    companyId: 'company-1',
    defaultBranchId: null,
    isActive: true,
  },
  branchRoles: ['sales.create'],
  isAuthenticated: true,
};

function installBrowserStorage(): Map<string, string> {
  const store = new Map<string, string>();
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

describe('android auth session storage', () => {
  afterEach(() => {
    vi.doUnmock('@capacitor/preferences');
    vi.resetModules();
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('does not hand the raw access token to Capacitor Preferences or localStorage', async () => {
    const store = installBrowserStorage();
    const set = vi.fn().mockResolvedValue(undefined);
    vi.resetModules();
    vi.doMock('@capacitor/preferences', () => ({
      Preferences: {
        get: vi.fn().mockResolvedValue({ value: null }),
        set,
        remove: vi.fn().mockResolvedValue(undefined),
      },
    }));
    const { setAuthSessionInStorage } = await import('./secureStorage');

    await setAuthSessionInStorage(SESSION);

    const preferencesPayload = JSON.stringify(set.mock.calls);
    const localStoragePayload = [...store.values()].join('\n');
    expect(preferencesPayload).not.toContain(ACCESS_TOKEN);
    expect(localStoragePayload).not.toContain(ACCESS_TOKEN);
  });

  it('clears the stored session on sign-out', async () => {
    const store = installBrowserStorage();
    const remove = vi.fn().mockResolvedValue(undefined);
    vi.resetModules();
    vi.doMock('@capacitor/preferences', () => ({
      Preferences: {
        get: vi.fn().mockResolvedValue({ value: null }),
        set: vi.fn().mockResolvedValue(undefined),
        remove,
      },
    }));
    const { setAuthSessionInStorage, removeAuthSession } = await import('./secureStorage');

    await setAuthSessionInStorage(SESSION);
    await removeAuthSession();

    expect(remove).toHaveBeenCalledWith({ key: 'smart_retail_os_auth_session' });
    expect(store.size).toBe(0);
  });
});
