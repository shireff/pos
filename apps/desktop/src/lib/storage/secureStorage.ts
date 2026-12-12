import { isTauri, tauriInvoke } from '../../bootstrap/tauri-bridge';

const STORAGE_KEY = 'smart_retail_os_auth_session';

export interface AuthSessionStorageEntry {
  /**
   * Held in memory (or in the OS credential store under Tauri) only. It is
   * never written to browser storage: Security.md §2.3 allows the access token
   * in memory or a secure storage API, not plaintext on disk.
   */
  token: string | null;
  user: {
    id: string;
    email: string;
    name: string;
    companyId?: string;
  } | null;
}

/** What the browser fallback persists: identity only, no credentials. */
interface PersistedUserSnapshot {
  user: AuthSessionStorageEntry['user'];
}

function parseStoredSession(value: string | null): AuthSessionStorageEntry | null {
  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as Partial<AuthSessionStorageEntry>;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    // A token is never read back out of plaintext storage; a stored one is
    // ignored so an older build cannot reintroduce it.
    return {
      token: null,
      user: parsed.user ?? null,
    };
  } catch {
    return null;
  }
}

export async function getAuthSession(): Promise<AuthSessionStorageEntry | null> {
  if (!isTauri()) {
    return parseStoredSession(
      typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null,
    );
  }

  try {
    const session = await tauriInvoke<AuthSessionStorageEntry | null>('get_auth_session');
    return session;
  } catch {
    return null;
  }
}

export function getAuthSessionSync(): AuthSessionStorageEntry | null {
  if (typeof window === 'undefined') {
    return null;
  }

  return parseStoredSession(localStorage.getItem(STORAGE_KEY));
}

export async function setAuthSessionInStorage(session: AuthSessionStorageEntry): Promise<void> {
  const snapshot: PersistedUserSnapshot = { user: session.user };

  if (!isTauri()) {
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    }
    return;
  }

  try {
    // The OS credential store is a secure storage API, so the token may go there.
    await tauriInvoke<void>('save_auth_session', { session });
  } catch {
    // Fall back to browser storage without the token.
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    }
  }
}

export async function removeAuthSession(): Promise<void> {
  if (!isTauri()) {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
    return;
  }

  try {
    await tauriInvoke<void>('clear_auth_session');
  } catch {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  }
}
