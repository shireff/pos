import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import axios from 'axios';
import { client } from '../api/client';
import { ApiEndpoints } from '../api/endpoints';
import { storeTenantSlug } from '../tenant';
import type { RootState } from './index';
import {
  getAuthSession,
  getAuthSessionSync,
  removeAuthSession,
  setAuthSessionInStorage,
} from '../storage/secureStorage';

interface AuthUser {
  id: string;
  email: string;
  name: string;
  companyId?: string;
  branchRoles?: string[];
}

interface LoginPayload {
  email: string;
  password: string;
  companyId?: string;
}

interface RestoreSessionResult {
  token: string | null;
  user: AuthUser | null;
}

/** Structured reject value so the UI can translate by code. */
interface AuthRejectValue {
  message: string;
  code: string;
}

export interface AuthState {
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  token: string | null;
  user: AuthUser | null;
  /** Raw English message from the server (fallback). */
  error: string | null;
  /** Machine-readable code for client-side i18n lookup. */
  errorCode: string | null;
  challengeToken: string | null;
  mfaRequired: boolean;
  branchRoles: string[];
}

const persistedSession = getAuthSessionSync();

const initialState: AuthState = {
  status: 'idle',
  token: persistedSession?.token ?? null,
  user: persistedSession?.user ?? null,
  error: null,
  errorCode: null,
  challengeToken: null,
  mfaRequired: false,
  branchRoles: [],
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function extractAxiosError(error: unknown): AuthRejectValue {
  if (axios.isAxiosError(error)) {
    const errData = (error.response?.data as { error?: { message?: string; code?: string } })
      ?.error;
    return {
      message: errData?.message ?? error.message,
      code: errData?.code ?? 'NETWORK_ERROR',
    };
  }
  return {
    message: error instanceof Error ? error.message : 'An unexpected error occurred.',
    code: 'INTERNAL_SERVER_ERROR',
  };
}

// ─── Thunks ───────────────────────────────────────────────────────────────────

export const login = createAsyncThunk<
  RestoreSessionResult,
  LoginPayload,
  { rejectValue: AuthRejectValue }
>('auth/login', async (payload, thunkAPI) => {
  try {
    // The company code the cashier types is the shop's slug, and the API
    // resolves the tenant from the header the client attaches, not from the
    // request body. An install that has no licence or stored slug yet - a first
    // run, or a machine whose licence was replaced - could type the right code
    // and still be refused with "no client at this address". Writing it down
    // first is the same first-run path the tenant resolver documents.
    if (payload.companyId?.trim()) storeTenantSlug(payload.companyId);

    const body = {
      email: payload.email,
      password: payload.password,
      // The field on the sign-in screen is the shop's code, which the API calls
      // the tenant slug and checks against the link the request arrived on. It
      // used to be sent as `companyId`, which the API compares against the
      // company's own id, so every sign-in from the app was refused with
      // TENANT_MISMATCH - and with a message that said nothing useful.
      tenantSlug: payload.companyId,
      deviceFingerprint: 'desktop-client',
      deviceType: 'desktop',
    };

    type LoginResponseData = {
      accessToken?: string;
      refreshToken?: string;
      challengeToken?: string;
      user?: { id: string; companyId: string; email: string; name: string };
      admin?: { id: string; email: string; name: string; role: string };
    };

    const response = await client.post<{ data?: LoginResponseData } & LoginResponseData>(
      ApiEndpoints.AuthLogin,
      body,
    );
    const raw = response.data;
    const resData: LoginResponseData = raw.data ?? raw;

    const token: string | null = resData.accessToken ?? resData.challengeToken ?? null;
    const userData = resData.user ?? resData.admin;
    const user: AuthUser | null = userData
      ? {
        id: userData.id,
        email: userData.email,
        name: userData.name,
        companyId: (userData as { companyId?: string }).companyId,
      }
      : null;

    if (token && !resData.challengeToken) {
      await setAuthSessionInStorage({ token, user });
    }

    return { token, user };
  } catch (error) {
    return thunkAPI.rejectWithValue(extractAxiosError(error));
  }
});

export const fetchMe = createAsyncThunk<
  { userId: string; companyId: string; branchRoles: string[] },
  void,
  { rejectValue: AuthRejectValue }
>('auth/fetchMe', async (_, thunkAPI) => {
  try {
    const response = await client.get(ApiEndpoints.AuthMe);
    return (response.data as { data: { userId: string; companyId: string; branchRoles: string[] } }).data;
  } catch (error) {
    return thunkAPI.rejectWithValue(extractAxiosError(error));
  }
});

export const restoreSession = createAsyncThunk<RestoreSessionResult | null>(
  'auth/restoreSession',
  async () => {
    const session = await getAuthSession();
    if (!session) return null;
    return { token: session.token, user: session.user };
  },
);

export const logout = createAsyncThunk('auth/logout', async () => {
  await removeAuthSession();
});

export const refreshToken = createAsyncThunk<
  { token: string },
  void,
  { rejectValue: AuthRejectValue; state: RootState }
>('auth/refreshToken', async (_, thunkAPI) => {
  try {
    const currentToken = thunkAPI.getState().auth.token;
    if (!currentToken) {
      return thunkAPI.rejectWithValue({ message: 'No session to refresh', code: 'UNAUTHORIZED' });
    }

    const response = await client.post(
      ApiEndpoints.AuthRefresh,
      {},
      { headers: { Authorization: `Bearer ${currentToken}` } },
    );
    const newToken: string =
      (response.data as { data?: { accessToken?: string }; accessToken?: string }).data
        ?.accessToken ??
      (response.data as { accessToken?: string }).accessToken ??
      '';

    if (!newToken) {
      return thunkAPI.rejectWithValue({ message: 'No token in refresh response', code: 'UNAUTHORIZED' });
    }

    const session = await import('../storage/secureStorage').then((m) => m.getAuthSession());
    await import('../storage/secureStorage').then((m) =>
      m.setAuthSessionInStorage({ token: newToken, user: session?.user ?? null }),
    );
    return { token: newToken };
  } catch (error) {
    return thunkAPI.rejectWithValue(extractAxiosError(error));
  }
});

// ─── Slice ────────────────────────────────────────────────────────────────────

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    clearMfaState(state) {
      state.challengeToken = null;
      state.mfaRequired = false;
      state.error = null;
      state.errorCode = null;
    },
  },
  extraReducers: (builder) => {
    builder
      // login
      .addCase(login.pending, (state) => {
        state.status = 'loading';
        state.error = null;
        state.errorCode = null;
      })
      .addCase(login.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.error = null;
        state.errorCode = null;

        const isChallenge = Boolean(
          action.payload.token &&
          (action.payload.token.startsWith('challenge_') ||
            action.payload.token.includes('challenge')),
        );

        if (isChallenge) {
          state.challengeToken = action.payload.token;
          state.mfaRequired = true;
          state.token = null;
          state.user = null;
        } else {
          state.token = action.payload.token;
          state.user = action.payload.user;
          state.challengeToken = null;
          state.mfaRequired = false;
        }
      })
      .addCase(login.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload?.message ?? action.error.message ?? 'Login failed';
        state.errorCode = action.payload?.code ?? 'INTERNAL_SERVER_ERROR';
      })

      // fetchMe
      .addCase(fetchMe.fulfilled, (state, action) => {
        state.branchRoles = action.payload.branchRoles;
        if (state.user) state.user.branchRoles = action.payload.branchRoles;
      })

      // restoreSession
      .addCase(restoreSession.fulfilled, (state, action) => {
        if (action.payload) {
          state.status = 'succeeded';
          state.token = action.payload.token;
          state.user = action.payload.user;
        } else {
          state.status = 'idle';
          state.token = null;
          state.user = null;
        }
        state.error = null;
        state.errorCode = null;
      })

      // logout
      .addCase(logout.fulfilled, (state) => {
        state.status = 'idle';
        state.token = null;
        state.user = null;
        state.error = null;
        state.errorCode = null;
        state.challengeToken = null;
        state.mfaRequired = false;
        state.branchRoles = [];
      })

      // refreshToken
      .addCase(refreshToken.fulfilled, (state, action) => {
        state.token = action.payload.token;
      })
      .addCase(refreshToken.rejected, (state) => {
        // Silent fail — expired refresh means full re-login
        state.token = null;
        state.user = null;
        state.status = 'idle';
      });
  },
});

export const { clearMfaState } = authSlice.actions;
export default authSlice.reducer;
