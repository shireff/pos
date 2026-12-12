/**
 * The stock aggregate must be scoped to the caller's company, and the product
 * id must never reach the database as a pattern.
 *
 * These assert on the queries the route builds, because that is where the
 * tenant boundary lives: the route reads company_id from the token and then has
 * to use it. Both tests were red against the route before this change.
 */
import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const seen: { pipeline: unknown[]; variantFilter: Record<string, unknown> | null } = {
  pipeline: [],
  variantFilter: null,
};

vi.mock('../../../../../../lib/cloud-db', () => ({
  getMongoDb: async () => ({
    collection: (name: string) => {
      if (name === 'product_variants') {
        return {
          find: (filter: Record<string, unknown>) => {
            seen.variantFilter = filter;
            return {
              toArray: async () =>
                filter.product_id === 'variant-1' ? [{ _id: 'variant-1' }] : [],
            };
          },
        };
      }
      return {
        aggregate: (pipeline: unknown[]) => {
          seen.pipeline = pipeline;
          return { toArray: async () => [] };
        },
      };
    },
  }),
}));

vi.mock('../../../../../../lib/auth', () => ({
  getCompanyId: () => 'company-a',
}));

import { GET } from './route';

async function call(id: string) {
  const request = new NextRequest(`http://localhost/api/v1/products/${id}/stock`);
  return GET(request, { params: Promise.resolve({ id }) });
}

describe('product stock aggregate', () => {
  it('scopes the stock movement match to the company in the token', async () => {
    await call('variant-1');

    const first = seen.pipeline[0] as { $match: Record<string, unknown> };
    expect(first.$match).toHaveProperty('company_id', 'company-a');
    expect(first.$match.product_variant_id).toEqual({ $in: ['variant-1'] });
  });

  it('treats the product id as a literal, not as a regular expression', async () => {
    await call('.*');

    // The id reaches the variant lookup as an exact value, and no stage of the
    // aggregation carries a pattern built from it.
    expect(seen.variantFilter).toMatchObject({ product_id: '.*', company_id: 'company-a' });
    expect(JSON.stringify(seen.pipeline)).not.toContain('$regex');
  });
});
