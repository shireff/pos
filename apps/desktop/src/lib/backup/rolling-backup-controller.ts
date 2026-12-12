import { client } from '@packages/ui-components';
import { getLocale } from '@packages/shared-kernel';
import { rollingBackupApi } from '../api/backups';
import { getAuthSession, getAuthSessionSync } from '../storage/secureStorage';
import { resolveTenantSlug } from '../tenant';

/**
 * The three moments the shop's backup is refreshed, from the app's side.
 *
 * - the daily run and the catch-up happen in the API (it owns the clock and the
 *   database), and this only asks for the session to be opened;
 * - a settings change is noticed here, because every settings screen goes
 *   through the shared API client;
 * - closing the app sends one last request.
 *
 * The closing request is a `keepalive` fetch rather than a normal one: the
 * window is about to go away, and the API runs in its own process, so the write
 * finishes after this window is gone. Sending it with the client would be
 * cancelled with the page.
 */

const SETTINGS_DEBOUNCE_MS = 3_000;
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3001';

type Listener = () => void;

class RollingBackupController {
  private started = false;
  private settingsTimer: ReturnType<typeof setTimeout> | null = null;
  private closing = false;
  private listeners = new Set<Listener>();
  private authorization: string | null = null;
  private tenantSlug: string | null = null;

  /** Called once per app session, after sign-in. */
  public async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    await this.rememberCredentials();

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', this.handleClosing);
      window.addEventListener('pagehide', this.handleClosing);
    }

    try {
      await rollingBackupApi.startSession();
    } catch {
      // The shop can sell without the API answering this: the daily run and the
      // next open will catch up.
    }
    this.notify();
  }

  /** A settings write succeeded: one backup, a moment later, however many saves. */
  public settingsChanged(): void {
    if (this.settingsTimer) clearTimeout(this.settingsTimer);
    this.settingsTimer = setTimeout(() => {
      this.settingsTimer = null;
      void this.rememberCredentials();
      void rollingBackupApi
        .run('settings-change')
        .catch(() => undefined)
        .finally(() => this.notify());
    }, SETTINGS_DEBOUNCE_MS);
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  private async rememberCredentials(): Promise<void> {
    try {
      const session = await getAuthSession();
      this.authorization = session?.token ? `Bearer ${session.token}` : null;
      this.tenantSlug = resolveTenantSlug();
    } catch {
      this.authorization = null;
    }
  }

  private handleClosing = (): void => {
    if (this.closing) return;
    this.closing = true;

    // Read the token now rather than trusting the one cached at sign-in: it may
    // have been refreshed since.
    const cached = getAuthSessionSync();
    const authorization = cached?.token ? `Bearer ${cached.token}` : this.authorization;
    // No token at all means no request to send; the next open catches up.
    if (!authorization) return;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: authorization,
      'Accept-Language': getLocale(),
    };
    if (this.tenantSlug) headers['X-Tenant-Slug'] = this.tenantSlug;

    try {
      void fetch(`${API_BASE}/api/v1/backups/rolling`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ trigger: 'app-close' }),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      /* the window is going away; nothing useful to do with an error */
    }
  };
}

export const rollingBackup = new RollingBackupController();

/**
 * Notices a successful settings write anywhere in the app.
 *
 * Installed once, so a settings screen added later is covered without having to
 * remember this file. Only writes count: reading settings changes nothing.
 */
export function installSettingsChangeTrigger(): void {
  client.interceptors.response.use((response) => {
    const method = (response.config.method ?? 'get').toUpperCase();
    const url = response.config.url ?? '';
    if (method !== 'GET' && method !== 'HEAD' && url.includes('/settings')) {
      rollingBackup.settingsChanged();
    }
    return response;
  });
}
