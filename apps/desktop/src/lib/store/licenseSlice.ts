import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import axios from 'axios';
import { client } from '../api/client';
import { ApiEndpoints } from '../api/endpoints';
import type { OfflineLicenseFile } from '@packages/domain-billing';
import {
  clearOfflineLicense,
  loadOfflineLicense,
  saveOfflineLicense,
  checkStoredLicense,
} from '../licensing/offline-license-store';

/** The license exactly as the API defines it. */
export interface LicenseInfo {
  id: string;
  companyId: string;
  licenseNumber: string;
  issuedBy: string;
  issuedAt: string;
  validFrom: string;
  validTo: string;
  status: 'pending' | 'active' | 'suspended' | 'expired' | 'revoked';
  licenseName: string | null;
  pointsOfSaleLimit: number;
  allowMultiplePos: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
  notes: string | null;
}

export interface LicenseState {
  companyName: string | null;
  license: LicenseInfo | null;
  displayName: string;
  offlineLicense: OfflineLicenseFile | null;
  /** Where the current answer came from: the server, or the local signed file. */
  source: 'server' | 'offline' | null;
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  error: string | null;
}

const initialState: LicenseState = {
  companyName: null,
  license: null,
  displayName: '',
  offlineLicense: null,
  source: null,
  status: 'idle',
  error: null,
};

/**
 * Reads the tenant's license. On success the signed offline file is stored so a
 * later run with no network still knows its license; on failure the stored file
 * is verified locally and used instead.
 */
export const fetchLicense = createAsyncThunk<
  {
    companyName: string | null;
    license: LicenseInfo | null;
    displayName: string;
    offlineLicense: OfflineLicenseFile | null;
    source: 'server' | 'offline';
  },
  void,
  { rejectValue: string }
>('license/fetch', async (_, thunkAPI) => {
  try {
    const response = await client.get(ApiEndpoints.License);
    const data = response.data.data as {
      companyName: string | null;
      license: LicenseInfo | null;
      displayName: string;
      offlineLicense: OfflineLicenseFile | null;
    };
    // A renewed license replaces the stored file; no file at all means the
    // license no longer permits selling offline, so the stored copy goes too.
    if (data.offlineLicense) saveOfflineLicense(data.offlineLicense);
    else clearOfflineLicense();
    return { ...data, source: 'server' as const };
  } catch (error) {
    const stored = loadOfflineLicense();
    if (stored) {
      const check = await checkStoredLicense(stored.payload.companyId);
      if (check.valid) {
        return {
          companyName: null,
          license: null,
          displayName: check.licenseName ?? '',
          offlineLicense: stored,
          source: 'offline' as const,
        };
      }
    }

    if (axios.isAxiosError(error)) {
      const message = (error.response as { data?: { error?: { message?: string } } })?.data?.error
        ?.message;
      return thunkAPI.rejectWithValue(message ?? error.message);
    }
    return thunkAPI.rejectWithValue('Failed to load the license');
  }
});

/** The tenant's request: creates a pending license that unlocks nothing yet. */
export const requestLicense = createAsyncThunk<
  { license: LicenseInfo | null; displayName: string },
  { notes?: string } | void,
  { rejectValue: string }
>('license/request', async (arg, thunkAPI) => {
  try {
    await client.post(ApiEndpoints.LicenseRequests, { notes: (arg ?? {})?.notes });
    // Read it back so the panel shows the pending record the platform will act on.
    const response = await client.get(ApiEndpoints.License);
    return response.data.data as { license: LicenseInfo | null; displayName: string };
  } catch (error) {
    if (axios.isAxiosError(error)) {
      const message = (error.response as { data?: { error?: { message?: string } } })?.data?.error
        ?.message;
      return thunkAPI.rejectWithValue(message ?? error.message);
    }
    return thunkAPI.rejectWithValue('Failed to request a license');
  }
});

const licenseSlice = createSlice({
  name: 'license',
  initialState,
  reducers: {
    clearLicense(state) {
      state.companyName = null;
      state.license = null;
      state.displayName = '';
      state.offlineLicense = null;
      state.source = null;
      state.status = 'idle';
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchLicense.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchLicense.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.companyName = action.payload.companyName;
        state.license = action.payload.license;
        state.displayName = action.payload.displayName;
        state.offlineLicense = action.payload.offlineLicense;
        state.source = action.payload.source;
      })
      .addCase(requestLicense.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.license = action.payload.license;
        state.displayName = action.payload.displayName;
        state.error = null;
      })
      .addCase(requestLicense.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? 'Failed to request a license';
      })
      .addCase(fetchLicense.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? 'Failed to load the license';
      });
  },
});

export const { clearLicense } = licenseSlice.actions;
export default licenseSlice.reducer;
