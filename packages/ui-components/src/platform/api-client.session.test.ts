import { describe, expect, it, beforeEach } from 'vitest';
import { client, configureApiClient } from './api-client';
import { setSessionToken } from './session-token';

/**
 * Every request carries the token of the person who is signed in.
 *
 * This is the bug that made the Android app unable to sell: the token lived in
 * the store, the client looked for it in storage, and storage is not allowed to
 * keep it, so the request went out anonymous and the 401 handler signed the
 * person back out. The header is asserted here rather than left to a screen.
 */
interface CapturedRequest {
  headers: Record<string, unknown>;
}

function captureNextRequest(): () => CapturedRequest {
  let captured: CapturedRequest | null = null;
  client.defaults.adapter = async (config) => {
    captured = { headers: { ...(config.headers as unknown as Record<string, unknown>) } };
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
  };
  return () => {
    if (!captured) throw new Error('no request was made');
    return captured;
  };
}

describe('the authorization header', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: '' });
    setSessionToken(null);
  });

  it('sends the run token when the shell cannot read one back from storage', async () => {
    setSessionToken('token-abc');
    const request = captureNextRequest();

    await client.get('/api/v1/products');

    expect(request().headers.Authorization).toBe('Bearer token-abc');
  });

  it('prefers a token the shell can read from its own credential store', async () => {
    configureApiClient({ baseUrl: '', getAccessToken: () => 'stored-token' });
    setSessionToken('token-abc');
    const request = captureNextRequest();

    await client.get('/api/v1/products');

    expect(request().headers.Authorization).toBe('Bearer stored-token');
  });

  it('falls back to the run token when the credential store has nothing', async () => {
    configureApiClient({ baseUrl: '', getAccessToken: () => null });
    setSessionToken('token-abc');
    const request = captureNextRequest();

    await client.get('/api/v1/products');

    expect(request().headers.Authorization).toBe('Bearer token-abc');
  });

  it('sends no header at all when nobody is signed in', async () => {
    const request = captureNextRequest();

    await client.get('/api/v1/products');

    expect(request().headers.Authorization).toBeUndefined();
  });
});
