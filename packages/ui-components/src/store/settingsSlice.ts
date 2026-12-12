import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import axios from 'axios';
import { client } from '../platform/api-client';
import { ApiEndpoints } from '../platform/endpoints';

/**
 * The shop's own settings, resolved by the server.
 *
 * A setting arrives with the value, the layer that decided it, and — for a
 * feature the platform has to allow — whether the grant is missing. A missing
 * grant is shown as such and the control is disabled, rather than a switch that
 * looks live and does nothing.
 */
export interface TenantSetting {
  key: string;
  value: boolean | string | number;
  source: 'platform' | 'company' | 'branch' | 'default';
  blockedByPlatform: boolean;
  label: string;
  labelAr?: string;
  description: string;
  type: 'boolean' | 'string' | 'number';
  platformGate: boolean;
}

export interface SettingsState {
  settings: TenantSetting[];
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  savingKey: string | null;
  error: string | null;
}

const initialState: SettingsState = {
  settings: [],
  status: 'idle',
  savingKey: null,
  error: null,
};

function messageOf(error: unknown): string {
  if (axios.isAxiosError(error)) {
    return (
      (error.response?.data as { error?: { message?: string } })?.error?.message ?? error.message
    );
  }
  return (error as Error)?.message ?? 'Unexpected error';
}

export const fetchSettings = createAsyncThunk<TenantSetting[], void, { rejectValue: string }>(
  'settings/fetch',
  async (_, thunkAPI) => {
    try {
      const response = await client.get(ApiEndpoints.Settings);
      return (response.data?.data?.settings ?? []) as TenantSetting[];
    } catch (error) {
      return thunkAPI.rejectWithValue(messageOf(error));
    }
  },
);

export const updateSetting = createAsyncThunk<
  TenantSetting,
  { key: string; value: boolean | string | number },
  { rejectValue: string }
>('settings/update', async ({ key, value }, thunkAPI) => {
  try {
    const response = await client.patch(ApiEndpoints.Settings, { key, value });
    return response.data?.data?.setting as TenantSetting;
  } catch (error) {
    return thunkAPI.rejectWithValue(messageOf(error));
  }
});

const settingsSlice = createSlice({
  name: 'settings',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchSettings.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchSettings.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.settings = action.payload;
      })
      .addCase(fetchSettings.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? 'Could not load settings';
      })
      .addCase(updateSetting.pending, (state, action) => {
        state.savingKey = action.meta.arg.key;
        state.error = null;
      })
      .addCase(updateSetting.fulfilled, (state, action) => {
        state.savingKey = null;
        state.settings = state.settings.map((setting) =>
          setting.key === action.payload.key ? { ...setting, ...action.payload } : setting,
        );
      })
      .addCase(updateSetting.rejected, (state, action) => {
        state.savingKey = null;
        state.error = action.payload ?? 'Could not save the setting';
      });
  },
});

export default settingsSlice.reducer;
