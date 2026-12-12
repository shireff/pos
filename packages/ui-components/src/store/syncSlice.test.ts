/**
 * The sync slice speaks the API's vocabulary.
 *
 * The resolve thunk posted `{ resolution: 'keep_local' }` to a route whose
 * schema accepts `{ winner: 'local' | 'remote' | 'merge' }`, so every resolution
 * the screen sent was answered 400 and no conflict could ever be closed from the
 * desktop. The conflict type also named `localPayload` / `remotePayload`, which
 * the route has never returned. This test drives the thunks through a real store
 * and pins the request body and the field names.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';

const posted: { url: string; body: unknown }[] = [];
const answered = { data: { success: true, data: [] as unknown[] } };
const setList = (rows: unknown[]) => {
  answered.data.data = rows;
};

vi.mock('../platform/api-client', () => ({
  client: {
    get: async () => answered,
    post: async (url: string, body: unknown) => {
      posted.push({ url, body });
      return {
        data: {
          success: true,
          data: { id: 'conflict-1', status: 'resolved_local', field: 'price', auditTrail: [] },
        },
      };
    },
  },
}));

import reducer, { fetchConflicts, resolveConflict } from './syncSlice';

function store() {
  return configureStore({ reducer: { sync: reducer } });
}

describe('sync slice contract', () => {
  beforeEach(() => {
    posted.length = 0;
  });

  it('posts the winner vocabulary the resolve route validates', async () => {
    const s = store();
    await s.dispatch(resolveConflict({ conflictId: 'conflict-1', winner: 'local' }));

    expect(posted).toHaveLength(1);
    expect(posted[0].url).toBe('/api/v1/sync/conflicts/conflict-1/resolve');
    expect(posted[0].body).toEqual({ winner: 'local', resolvedValue: undefined });
  });

  it('carries the merged value when the winner is merge', async () => {
    const s = store();
    await s.dispatch(
      resolveConflict({ conflictId: 'conflict-1', winner: 'merge', resolvedValue: { price: 110 } }),
    );

    expect(posted[0].body).toEqual({ winner: 'merge', resolvedValue: { price: 110 } });
  });

  it('reads the conflict fields the route returns', async () => {
    setList([
      {
        id: 'conflict-1',
        companyId: 'company-1',
        entityType: 'product',
        entityId: 'product-1',
        field: 'price',
        localValue: 100,
        remoteValue: 120,
        status: 'unresolved',
        createdAt: new Date().toISOString(),
      },
    ]);

    const s = store();
    await s.dispatch(fetchConflicts());

    const state = s.getState().sync;
    expect(state.conflicts).toHaveLength(1);
    expect(state.conflicts[0].entityType).toBe('product');
    expect(state.conflicts[0].localValue).toBe(100);
  });
});
