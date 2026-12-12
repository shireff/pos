import { tauriInvoke, isTauri } from './tauri-bridge';

/**
 * The desktop startup gate.
 *
 * An installed app must never come up against a missing or empty data folder:
 * a till that shows no products and no sales looks like a working shop that lost
 * its takings. Outside a packaged app (browser dev mode, tests) there is nothing
 * to check, so the gate stays out of the way.
 */
export async function desktopStartupProblem(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    // The check lives in the Rust shell: the webview has no filesystem access,
    // and the same function runs in setup() before a window is shown.
    const status = await tauriInvoke<{ ok: boolean; message: string | null }>('data_root_status');
    return status.ok ? null : status.message;
  } catch (error) {
    // An older build without the command must not be blocked by a missing check;
    // the native gate in setup() still applies.
    console.warn('[startup-gate] data_root_status unavailable', error);
    return null;
  }
}
