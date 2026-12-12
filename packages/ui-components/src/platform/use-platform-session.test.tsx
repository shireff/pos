import { describe, expect, it, beforeEach } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { getSessionToken, setSessionToken } from './session-token';
import { usePlatformSession } from './use-platform-session';

/**
 * A shell that renders this hook signs in and can immediately call the API.
 *
 * The failure this prevents is silent: without the hook the app signs in, the
 * store holds a token, the client sends nothing, and every screen looks broken.
 */
function Probe(): null {
  usePlatformSession();
  return null;
}

function renderWithSession(token: string | null): void {
  const store = configureStore({
    reducer: {
      auth: (
        state = { token, user: token ? { id: 'user-1', companyId: 'company-1' } : null, branchRoles: [] },
      ) => state,
    },
  });
  const tree = (
    <Provider store={store as never}>
      <Probe />
    </Provider>
  );
  renderToString(tree);
}

describe('usePlatformSession', () => {
  beforeEach(() => {
    setSessionToken(null);
  });

  it('hands the signed-in token to the API client', () => {
    renderWithSession('token-abc');
    expect(getSessionToken()).toBe('token-abc');
  });

  it('clears the client when the session ends', () => {
    renderWithSession('token-abc');
    renderWithSession(null);
    expect(getSessionToken()).toBeNull();
  });

  it('replaces the previous person rather than keeping the first token', () => {
    renderWithSession('token-first');
    renderWithSession('token-second');
    expect(getSessionToken()).toBe('token-second');
  });
});
