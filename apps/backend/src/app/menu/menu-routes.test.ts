/**
 * The two menu addresses, and the gate between them.
 *
 * The rules under test:
 *   - the local menu on the shop network is not gated: a shop that bought nothing
 *     still has a menu, and it keeps working when the internet does not;
 *   - the public menu needs the platform's grant AND the owner's switch, and
 *     either one missing answers "not found", the same as a shop that does not
 *     exist, so the address does not reveal what the platform has sold;
 *   - the page is generated from the catalogue and carries the address of the mode
 *     it was served in, never the other one.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  companies: [] as Record<string, any>[],
  settings: [] as Record<string, any>[],
  categories: [] as Record<string, any>[],
  products: [] as Record<string, any>[],
  variants: [] as Record<string, any>[],
}));

function matches(doc: Record<string, any>, query: Record<string, any>): boolean {
  return Object.entries(query).every(([key, expected]) => {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$in' in expected) return (expected.$in as unknown[]).includes(actual);
      if ('$ne' in expected) return actual !== expected.$ne;
    }
    return actual === expected;
  });
}

function fakeDb() {
  const tables: Record<string, Record<string, any>[]> = {
    companies: state.companies,
    setting_values: state.settings,
    categories: state.categories,
    products: state.products,
    product_variants: state.variants,
    product_units: [],
  };
  return {
    collection: (name: string) => {
      const rows = tables[name] ?? [];
      return {
        find: (query: Record<string, any> = {}) => {
          const list = rows.filter((row) => matches(row, query));
          const api = { sort: () => api, limit: () => api, toArray: async () => list };
          return api;
        },
        findOne: async (query: Record<string, any> = {}) =>
          rows.find((row) => matches(row, query)) ?? null,
      };
    },
  };
}

vi.mock('../../lib/cloud-db', () => ({ getMongoDb: async () => fakeDb() }));

import { GET as localMenu } from './[slug]/route';
import { GET as publicMenu } from '../m/[slug]/route';

const SLUG = { params: Promise.resolve({ slug: 'el-shark' }) };
const request = () => new NextRequest('http://localhost/m/el-shark');

function seed(input: { granted: boolean; switchedOn: boolean; localAddress?: string }) {
  state.companies.length = 0;
  state.companies.push({
    _id: 'company-1',
    slug: 'el-shark',
    name: 'El Shark Restaurant',
    default_currency: 'EGP',
    default_language: 'en',
    timezone: 'Africa/Cairo',
    is_deleted: false,
  });
  state.settings.length = 0;
  if (input.granted) {
    state.settings.push({
      _id: 'company-1:platform:-:catalog.menu.public.enabled',
      key: 'catalog.menu.public.enabled',
      scope: 'platform',
      company_id: 'company-1',
      branch_id: null,
      value: true,
    });
  }
  if (input.switchedOn) {
    state.settings.push({
      _id: 'company-1:company:-:catalog.menu.public.enabled',
      key: 'catalog.menu.public.enabled',
      scope: 'company',
      company_id: 'company-1',
      branch_id: null,
      value: true,
    });
  }
  const address = input.localAddress ?? '192.168.1.20:3001';
  if (address !== '') {
    state.settings.push({
      _id: 'company-1:company:-:catalog.menu.localAddress',
      key: 'catalog.menu.localAddress',
      scope: 'company',
      company_id: 'company-1',
      branch_id: null,
      value: address,
    });
  }
  state.categories.length = 0;
  state.categories.push({
    _id: 'cat-1',
    company_id: 'company-1',
    name: { ar: 'مشروبات ساخنة', en: 'Hot drinks' },
    parent_id: null,
    sort_order: 1,
    level: 1,
    path: '1',
    is_deleted: false,
  });
  state.products.length = 0;
  state.products.push({
    _id: 'prod-1',
    company_id: 'company-1',
    category_id: 'cat-1',
    name: 'Tea',
    description: 'Black tea',
    image_url: null,
    base_unit_id: null,
    product_type: 'simple',
    is_bundle: false,
    is_serialized: false,
    requires_batch_tracking: false,
    is_deleted: false,
    created_at: new Date(),
    updated_at: new Date(),
  });
  state.variants.length = 0;
  state.variants.push({
    _id: 'var-1',
    product_id: 'prod-1',
    sku: 'SKU-1',
    price_piasters: 1500,
    cost_piasters: 500,
    is_deleted: false,
  });
}

describe('the public menu address', () => {
  it('is not found while the platform has not granted it, even if the shop switched it on', async () => {
    process.env.PUBLIC_MENU_BASE_URL = 'https://menu.example.com';
    seed({ granted: false, switchedOn: true });
    const response = await publicMenu(request(), SLUG);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('Tea');
  });

  it('is not found while the shop has not switched it on, even with the grant', async () => {
    process.env.PUBLIC_MENU_BASE_URL = 'https://menu.example.com';
    seed({ granted: true, switchedOn: false });
    const response = await publicMenu(request(), SLUG);
    expect(response.status).toBe(404);
  });

  it('serves the menu, from the catalogue, at the public address, once both are on', async () => {
    process.env.PUBLIC_MENU_BASE_URL = 'https://menu.example.com';
    seed({ granted: true, switchedOn: true });
    const response = await publicMenu(request(), SLUG);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('Tea');
    expect(html).toContain('Hot drinks');
    expect(html).toContain('15.00');
    expect(html).toContain('https://menu.example.com/m/el-shark');
    expect(html).not.toContain('192.168.1.20');
  });

  it('gives the same answer for a shop that does not exist', async () => {
    process.env.PUBLIC_MENU_BASE_URL = 'https://menu.example.com';
    seed({ granted: true, switchedOn: true });
    const response = await publicMenu(request(), { params: Promise.resolve({ slug: 'no-such-shop' }) });
    expect(response.status).toBe(404);
  });
});

describe('the local menu address', () => {
  it('serves the menu with no grant at all, at the address the shop entered once', async () => {
    seed({ granted: false, switchedOn: false, localAddress: '192.168.1.20:3001' });
    const response = await localMenu(request(), SLUG);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Tea');
    expect(html).toContain('http://192.168.1.20:3001/menu/el-shark');
  });

  it('says the address is missing rather than printing a code that goes nowhere', async () => {
    seed({ granted: false, switchedOn: false, localAddress: '' });
    const response = await localMenu(request(), SLUG);
    expect(response.status).toBe(503);
  });
});
