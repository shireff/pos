/**
 * Phase 20 — Security audit: the access token is never written to plaintext
 * persistent storage.
 *
 * Rule under test (docs/Security.md §2.3):
 *   "Access tokens ... are never persisted to disk in plaintext on the client —
 *    held in memory / secure storage APIs (Android Keystore, Tauri's OS
 *    credential store) only."
 *
 * Phase 20 TODO, Security Audit Checklist: "accessToken never written to
 * persistent storage — automated test."
 *
 * Two paths are exercised: the Tauri path (OS credential store — allowed) and
 * the browser path used when the desktop app runs outside Tauri.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const ACCESS_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ1LTEifQ.c2lnbmF0dXJl';

interface FakeStorage {
  store: Map<string, string>;
}

function installBrowserStorage(tauri: boolean): FakeStorage {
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
  (globalThis as unknown as { window: unknown }).window = tauri ? { __TAURI__: {} } : {};
  return { store };
}

describe('desktop auth session storage', () => {
  afterEach(() => {
    vi.doUnmock('../../bootstrap/tauri-bridge');
    vi.resetModules();
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('keeps the raw access token out of plaintext browser storage', async () => {
    const { store } = installBrowserStorage(false);
    vi.resetModules();
    const { setAuthSessionInStorage } = await import('./secureStorage');

    await setAuthSessionInStorage({
      token: ACCESS_TOKEN,
      user: { id: 'user-1', email: 'owner@example.test', name: 'Owner' },
    });

    const persisted = [...store.values()].join('\n');
    expect(persisted).not.toContain(ACCESS_TOKEN);
  });

  it('uses the native secure store and leaves browser storage untouched under Tauri', async () => {
    const { store } = installBrowserStorage(true);
    vi.resetModules();
    const invoke = vi.fn().mockResolvedValue(undefined);
    vi.doMock('../../bootstrap/tauri-bridge', () => ({
      isTauri: () => true,
      tauriInvoke: invoke,
    }));
    const { setAuthSessionInStorage } = await import('./secureStorage');

    await setAuthSessionInStorage({ token: ACCESS_TOKEN, user: null });

    expect(store.size).toBe(0);
    expect(invoke).toHaveBeenCalledWith('save_auth_session', {
      session: { token: ACCESS_TOKEN, user: null },
    });
  });

  it('clears the stored session on sign-out', async () => {
    const { store } = installBrowserStorage(false);
    vi.resetModules();
    const { setAuthSessionInStorage, removeAuthSession } = await import('./secureStorage');

    await setAuthSessionInStorage({ token: ACCESS_TOKEN, user: null });
    await removeAuthSession();

    expect(store.size).toBe(0);
  });
});
