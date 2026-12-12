import { createSlice, createAsyncThunk, type PayloadAction } from '@reduxjs/toolkit';
import axios from 'axios';
import { client } from '../api/client';
import { ApiEndpoints, buildEndpoint } from '../api/endpoints';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SyncEvent {
    aggregateType: string;
    aggregateId: string;
    sequenceNo: number;
    payload: Record<string, unknown>;
}

export interface SyncConflict {
    id: string;
    aggregateType: string;
    aggregateId: string;
    localPayload: Record<string, unknown>;
    remotePayload: Record<string, unknown>;
    status: 'pending' | 'resolved';
    createdAt: string;
}

export interface SyncState {
    lastSyncAt: string | null;
    pendingEvents: SyncEvent[];
    conflicts: SyncConflict[];
    error: string | null;
}

const initialState: SyncState = {
    lastSyncAt: null,
    pendingEvents: [],
    conflicts: [],
    error: null,
};

// ─── Thunks ───────────────────────────────────────────────────────────────────

// Push and pull are gone on purpose. They posted to /api/v1/sync/push and
// /api/v1/sync/pull, endpoints that do not exist: API.md §5.1 replaced that REST
// contract with the sync transport layer (LAN, Supabase Realtime, WebSocket
// relay). A slice that posts into nothing is worse than one that obviously does
// not sync, so the calls are removed until the transport is wired in here.

export const fetchConflicts = createAsyncThunk<
    SyncConflict[],
    { status?: 'pending' | 'resolved' } | void,
    { rejectValue: string }
>('sync/fetchConflicts', async (params, thunkAPI) => {
    try {
        const query = params?.status ? `?status=${params.status}` : '';
        const response = await client.get(`${ApiEndpoints.SyncConflicts}${query}`);
        return (response.data.data ?? []) as SyncConflict[];
    } catch (error) {
        if (axios.isAxiosError(error)) {
            return thunkAPI.rejectWithValue(
                (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                error.message,
            );
        }
        return thunkAPI.rejectWithValue('Failed to fetch sync conflicts');
    }
});

export const resolveConflict = createAsyncThunk<
    SyncConflict,
    {
        conflictId: string;
        resolution: 'keep_local' | 'keep_remote' | 'merged';
        mergedPayload?: Record<string, unknown>;
    },
    { rejectValue: string }
>('sync/resolveConflict', async ({ conflictId, resolution, mergedPayload }, thunkAPI) => {
    try {
        const endpoint = buildEndpoint(ApiEndpoints.SyncConflictResolve, { id: conflictId });
        const response = await client.post(endpoint, { resolution, mergedPayload });
        return response.data.data as SyncConflict;
    } catch (error) {
        if (axios.isAxiosError(error)) {
            return thunkAPI.rejectWithValue(
                (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                error.message,
            );
        }
        return thunkAPI.rejectWithValue('Failed to resolve conflict');
    }
});

// ─── Slice ────────────────────────────────────────────────────────────────────

const syncSlice = createSlice({
    name: 'sync',
    initialState,
    reducers: {
        queueEvent(state, action: PayloadAction<SyncEvent>) {
            state.pendingEvents.push(action.payload);
        },
        clearPendingEvents(state) {
            state.pendingEvents = [];
        },
    },
    extraReducers: (builder) => {
        builder
            .addCase(fetchConflicts.fulfilled, (state, action) => {
                state.conflicts = action.payload;
            })
            .addCase(resolveConflict.fulfilled, (state, action) => {
                const idx = state.conflicts.findIndex((c) => c.id === action.payload.id);
                if (idx !== -1) state.conflicts[idx] = action.payload;
            });
    },
});

export const { queueEvent, clearPendingEvents } = syncSlice.actions;
export default syncSlice.reducer;
