/**
 * The documented stock-adjustment path is served, by the same handler as
 * POST /api/v1/stock.
 *
 * Both shells post a manual adjustment to /api/v1/stock/adjustments (API.md
 * §4.4); the handler lives at /api/v1/stock, so every adjustment 404'd. This
 * asserts the documented path exists, shares the one implementation, and is
 * still gated.
 */
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as documented } from './route';
import { POST as canonical } from '../route';

describe('POST /api/v1/stock/adjustments', () => {
  it('is the same handler the adjustment is implemented in', () => {
    expect(documented).toBe(canonical);
  });

  it('refuses an unauthenticated caller', async () => {
    const response = await documented(
      new NextRequest('http://localhost/api/v1/stock/adjustments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ productId: 'p', warehouseId: 'w', quantity: 1, reason: 'x' }),
      }),
    );

    expect(response.status).toBe(401);
  });
});
