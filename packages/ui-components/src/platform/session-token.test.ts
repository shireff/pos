import { describe, expect, it, beforeEach } from 'vitest';
import { getSessionToken, setSessionToken } from './session-token';

/**
 * The run's token lives in memory, and only there.
 *
 * Both shells used to read the token back out of storage that is not allowed to
 * keep it, so the client had nothing to send and every request after sign-in was
 * unauthenticated. These are the rules the holder has to keep.
 */
describe('the session token holder', () => {
  beforeEach(() => {
    setSessionToken(null);
  });

  it('holds the token a shell signs in with', () => {
    setSessionToken('token-abc');
    expect(getSessionToken()).toBe('token-abc');
  });

  it('is empty before anyone signs in', () => {
    expect(getSessionToken()).toBeNull();
  });

  it('clears on sign-out rather than keeping the last person', () => {
    setSessionToken('token-abc');
    setSessionToken(null);
    expect(getSessionToken()).toBeNull();
  });

  it('treats a blank token as no token, so it is never sent as an empty header', () => {
    setSessionToken('   ');
    expect(getSessionToken()).toBeNull();
  });
});
