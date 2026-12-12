/**
 * The access token for this app run.
 *
 * It lives here, in memory, and nowhere else. Security.md §2.3 allows the token
 * in memory or in an OS credential store, never in plaintext on disk, so neither
 * shell persists it and neither can read a live one back from storage on every
 * request. That left the client with nothing to send: the desktop had a token
 * only inside Tauri (in a browser it read back `token: null`), and Android had
 * none on any install, so every call after sign-in went out unauthenticated and
 * the 401 handler then dropped the session the person had just created.
 *
 * One holder, written from the store, read by the client at request time.
 */
let sessionToken: string | null = null;

/** Sets the token for this run. A blank or missing value clears it. */
export function setSessionToken(token: string | null): void {
  sessionToken = typeof token === 'string' && token.trim().length > 0 ? token : null;
}

/** The token the API client should send, or null when nobody is signed in. */
export function getSessionToken(): string | null {
  return sessionToken;
}
