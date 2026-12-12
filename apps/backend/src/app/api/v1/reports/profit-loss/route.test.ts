/**
 * The documented profit-loss path is served, by the same handler as /pnl.
 *
 * Two clients ask for /api/v1/reports/profit-loss (API.md §4.6); the report was
 * implemented at /pnl, so the screen 404'd. This asserts the documented path
 * exists, is the same handler rather than a second copy, and is still gated.
 */
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as documented } from './route';
import { GET as canonical } from '../pnl/route';

describe('GET /api/v1/reports/profit-loss', () => {
  it('is the same handler the report is implemented in', () => {
    expect(documented).toBe(canonical);
  });

  it('refuses an unauthenticated caller', async () => {
    const response = await documented(
      new NextRequest('http://localhost/api/v1/reports/profit-loss'),
    );

    expect(response.status).toBe(401);
  });
});
