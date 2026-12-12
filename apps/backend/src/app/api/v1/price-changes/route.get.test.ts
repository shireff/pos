/**
 * GET /api/v1/price-changes — the list both shells read (API.md §4.7).
 *
 * The route served POST only, so the pricing screen's list and its pending-
 * approval queue were empty forever. This asserts the read returns what the
 * shells expect (an array in `data`, plus total/limit/offset), filters by status
 * and product, and is gated.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  changes: [] as Record<string, unknown>[],
  calls: [] as string[],
}));

vi.mock('@packages/infrastructure-mongodb', () => ({
  MongoPriceChangeRepository: class {
    public async findByCompany(_companyId: string, status?: string): Promise<unknown[]> {
      state.calls.push(`findByCompany:${status ?? 'all'}`);
      return state.changes.filter((change) => !status || change.status === status);
    }

    public async findByProduct(
      _companyId: string,
      productId: string,
      status?: string,
    ): Promise<unknown[]> {
      state.calls.push(`findByProduct:${productId}:${status ?? 'all'}`);
      return state.changes.filter(
        (change) =>
          change.productId === productId && (!status || change.status === status),
      );
    }
  },
}));

import { GET } from './route';
import { authHeaders } from '../../../../test-support/auth-token';

const changes = [
  { id: 'pc-1', productId: 'product-1', status: 'pending_approval', newPricePiasters: 5000 },
  { id: 'pc-2', productId: 'product-1', status: 'approved', newPricePiasters: 4500 },
  { id: 'pc-3', productId: 'product-2', status: 'rejected', newPricePiasters: 6000 },
];

function listRequest(query = '', permissions: string[] = ['pricing.change']): NextRequest {
  return new NextRequest(`http://localhost/api/v1/price-changes${query}`, {
    headers: authHeaders(permissions),
  });
}

describe('GET /api/v1/price-changes', () => {
  beforeEach(() => {
    state.changes = [...changes];
    state.calls.length = 0;
  });

  it('returns the whole list with a total, newest first from the repository', async () => {
    const response = await GET(listRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.map((change: { id: string }) => change.id)).toEqual(['pc-1', 'pc-2', 'pc-3']);
    expect(body.total).toBe(3);
    expect(body.limit).toBe(50);
    expect(body.offset).toBe(0);
    expect(state.calls).toEqual(['findByCompany:all']);
  });

  it('filters by status', async () => {
    const response = await GET(listRequest('?status=pending_approval'));
    const body = await response.json();

    expect(body.data.map((change: { id: string }) => change.id)).toEqual(['pc-1']);
    expect(state.calls).toEqual(['findByCompany:pending_approval']);
  });

  it('filters by product when one is named', async () => {
    const response = await GET(listRequest('?productId=product-1'));
    const body = await response.json();

    expect(body.data.map((change: { id: string }) => change.id)).toEqual(['pc-1', 'pc-2']);
    expect(state.calls).toEqual(['findByProduct:product-1:all']);
  });

  it('pages', async () => {
    const response = await GET(listRequest('?limit=1&offset=1'));
    const body = await response.json();

    expect(body.data.map((change: { id: string }) => change.id)).toEqual(['pc-2']);
    expect(body.total).toBe(3);
  });

  it('refuses a caller without pricing.change', async () => {
    const response = await GET(listRequest('', ['sales.view']));

    expect(response.status).toBe(403);
  });

  it('rejects an unknown status rather than silently listing everything', async () => {
    const response = await GET(listRequest('?status=maybe'));

    expect(response.status).toBe(400);
  });
});
