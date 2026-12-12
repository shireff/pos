import { createSlice, createAsyncThunk, type PayloadAction } from '@reduxjs/toolkit';
import axios from 'axios';
import { client } from '../platform/api-client';
import { ApiEndpoints, buildEndpoint } from '../platform/endpoints';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SyncEvent {
    aggregateType: string;
    aggregateId: string;
    sequenceNo: number;
    payload: Record<string, unknown>;
}

/**
 * A conflict as the API reports it (`GET /api/v1/sync/conflicts`).
 *
 * The slice used to declare `aggregateType` / `localPayload` / `remotePayload`,
 * which the route has never returned: it answers `entityType` / `entityId` /
 * `localValue` / `remoteValue`. The screen therefore read undefined for every
 * field it showed. The type now follows the route's payload.
 */
export interface SyncConflict {
    id: string;
    companyId: string;
    entityType: string;
    entityId: string;
    field: string;
    localValue: unknown;
    remoteValue: unknown;
    status: 'unresolved' | 'resolved_local' | 'resolved_remote' | 'resolved_merge';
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
    { status?: 'unresolved' | 'resolved_local' | 'resolved_remote' | 'resolved_merge' } | void,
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

/** The winner vocabulary the API's `ResolveConflictSchema` accepts. */
export type ConflictWinner = 'local' | 'remote' | 'merge';

export const resolveConflict = createAsyncThunk<
    { id: string; status: SyncConflict['status']; field: string },
    { conflictId: string; winner: ConflictWinner; resolvedValue?: unknown },
    { rejectValue: string }
>('sync/resolveConflict', async ({ conflictId, winner, resolvedValue }, thunkAPI) => {
    try {
        // The body has to be `{ winner, resolvedValue }`: the route validates
        // exactly those two keys. It used to send `{ resolution, mergedPayload }`
        // with the values `keep_local` / `keep_remote` / `merged`, so every
        // resolution was answered 400 and no conflict could be closed from here.
        const endpoint = buildEndpoint(ApiEndpoints.SyncConflictResolve, { id: conflictId });
        const response = await client.post(endpoint, { winner, resolvedValue });
        const data = response.data.data as {
            id: string;
            status: SyncConflict['status'];
            field: string;
        };
        return data;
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
                // The resolve route answers the resolution, not the whole
                // conflict, so the list entry is updated in place.
                const idx = state.conflicts.findIndex((c) => c.id === action.payload.id);
                if (idx !== -1) {
                    state.conflicts[idx] = {
                        ...state.conflicts[idx],
                        status: action.payload.status,
                    };
                }
            });
    },
});

export const { queueEvent, clearPendingEvents } = syncSlice.actions;
export default syncSlice.reducer;
