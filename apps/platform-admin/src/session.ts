/**
 * The master panel's own session storage.
 *
 * Deliberately not the tenant session and not the tenant storage key: an admin
 * token must never be readable by, or restored into, a tenant app running in
 * the same browser profile. The panel keeps it in sessionStorage under its own
 * key, so closing the tab ends the session.
 */
const SESSION_KEY = 'platform-admin.session';

export interface AdminSession {
  accessToken: string;
  admin: { id: string; name: string; email: string; role: string };
}

export function readSession(): AdminSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AdminSession;
    return parsed?.accessToken ? parsed : null;
  } catch {
    return null;
  }
}

export function writeSession(session: AdminSession): void {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
}
