/**
 * The settings system, end to end through the routes.
 *
 * The rules under test:
 *   - three layers, highest first: platform, then the tenant owner, then branch;
 *   - a platform value is locked, and a tenant write to it is refused with its
 *     own code rather than accepted and ignored;
 *   - ZATCA is platform-enabled only, so no tenant write of any kind is allowed;
 *   - the master panel's write is audited with the acting admin;
 *   - a price or quantity override is refused while the option is off, and every
 *     accepted one records who made it and what changed.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';

/**
 * The tenant signing key has to be in the environment before `lib/token.ts`
 * loads, because it captures the key in a module-level constant.
 */
const TENANT_KEY = vi.hoisted(() => {
  const key = 'test-tenant-signing-key-32-chars!!';
  process.env.JWT_SECRET = key;
  return key;
});

const state = vi.hoisted(() => ({
  settings: [] as Record<string, any>[],
  overrides: [] as Record<string, any>[],
  actions: [] as Record<string, any>[],
  admins: [] as Record<string, any>[],
  audits: [] as Record<string, any>[],
}));

function matches(doc: Record<string, any>, query: Record<string, any>): boolean {
  return Object.entries(query).every(([key, expected]) => {
    if (key === '$or') return (expected as Record<string, any>[]).some((q) => matches(doc, q));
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
    setting_values: state.settings,
    sale_override_records: state.overrides,
    platform_admin_actions: state.actions,
    platform_admins: state.admins,
    audit_entries: state.audits,
  };
  return {
    collection: (name: string) => {
      const rows = tables[name] ?? [];
      const cursor = (filtered: Record<string, any>[]) => {
        let list = filtered;
        const api = {
          sort: () => api,
          limit: (n: number) => {
            list = list.slice(0, n);
            return api;
          },
          toArray: async () => list,
        };
        return api;
      };
      return {
        find: (query: Record<string, any> = {}) => cursor(rows.filter((row) => matches(row, query))),
        findOne: async (query: Record<string, any> = {}) => rows.find((row) => matches(row, query)) ?? null,
        insertOne: async (row: Record<string, any>) => {
          rows.push(row);
          return { acknowledged: true };
        },
        updateOne: async (query: Record<string, any>, update: Record<string, any>) => {
          const row = rows.find((r) => matches(r, query));
          if (row) {
            Object.assign(row, update.$set ?? {});
            return { acknowledged: true, matchedCount: 1 };
          }
          rows.push({ ...(update.$set ?? {}), ...query });
          return { acknowledged: true, matchedCount: 0, upsertedCount: 1 };
        },
      };
    },
  };
}

vi.mock('../../../../lib/cloud-db', () => ({ getMongoDb: async () => fakeDb() }));
vi.mock('@packages/infrastructure-mongodb/src/mongo-connection', () => ({
  getMongoDb: async () => fakeDb(),
  MongoConnection: class {},
}));

import { GET as getSettings, PATCH as patchSettings } from './route';
import { GET as adminGetSettings, PATCH as adminPatchSettings } from '../../platform-admin/clients/[companyId]/settings/route';
import { GET as listOverrides, POST as createOverride } from '../sale-overrides/route';
import { JwtTokenIssuer, PlatformAdminTokenIssuer } from '../../../../lib/token';

const COMPANY = { params: Promise.resolve({ companyId: 'company-1' }) };

/**
 * A tenant request carries the tenant's link (here its slug) as well as its
 * token, because the tenant realm isolates by link: a token minted on one
 * client's link is refused on another's.
 */
function tenantRequest(path: string, init: { method?: string; body?: unknown; roles?: string[] } = {}) {
  const token = jwt.sign(
    {
      userId: 'user-cashier',
      companyId: 'company-1',
      tenantSlug: 'cairo-corner',
      branchRoles: init.roles ?? ['sales.create'],
    },
    TENANT_KEY,
    { expiresIn: '15m' },
  );
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      'x-tenant-slug': 'cairo-corner',
      'content-type': 'application/json',
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

function adminRequest(method = 'GET', body?: unknown) {
  const token = new PlatformAdminTokenIssuer().issueAdminAccessToken({ adminId: 'admin-founder' });
  return new NextRequest('http://localhost/api/platform-admin/clients/company-1/settings', {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function seed() {
  state.settings.length = 0;
  state.overrides.length = 0;
  state.actions.length = 0;
  state.admins.length = 0;
  state.audits.length = 0;
  state.admins.push({
    _id: 'admin-founder',
    email: 'founder@example.test',
    password_hash: 'scrypt$stub',
    role: 'super_admin',
    mfa_secret: 'JBSWY3DPEHPK3PXP',
    is_active: true,
    created_at: new Date('2026-01-01'),
    updated_at: new Date('2026-01-01'),
  });
}

function settingRow(overrides: Record<string, any>) {
  return {
    _id: `${overrides.company_id}:${overrides.scope}:${overrides.branch_id ?? '-'}:${overrides.key}`,
    company_id: 'company-1',
    branch_id: null,
    value: true,
    locked: false,
    updated_at: new Date('2026-01-01'),
    updated_by: 'actor',
    ...overrides,
  };
}

describe('tenant settings', () => {
  it('returns every setting resolved with the layer that decided it', async () => {
    seed();
    state.settings.push(
      settingRow({ key: 'pricing.pricesIncludeTax', scope: 'company', value: false }),
      settingRow({ key: 'pos.saleOverride.enabled', scope: 'platform', value: true }),
    );

    const response = await getSettings(tenantRequest('/api/v1/settings'));
    expect(response.status).toBe(200);

    const settings = (await response.json()).data.settings;
    const tax = settings.find((s: any) => s.key === 'pricing.pricesIncludeTax');
    const override = settings.find((s: any) => s.key === 'pos.saleOverride.enabled');

    expect(tax).toMatchObject({ value: false, source: 'company', blockedByPlatform: false });
    // Ungated: the platform value is the value.
    expect(override).toMatchObject({ value: true, source: 'platform' });
  });

  it('refuses a tenant write of a gated feature the platform has not granted', async () => {
    seed();

    const response = await patchSettings(
      tenantRequest('/api/v1/settings', {
        method: 'PATCH',
        body: { key: 'tax.zatca.enabled', value: true },
      }),
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('SETTING_NOT_GRANTED_BY_PLATFORM');
    // Nothing is stored: a value that would be ignored is a switch that lies.
    expect(state.settings).toHaveLength(0);
  });

  it('lets the owner turn a granted feature on, and reports it blocked again when the grant goes', async () => {
    seed();
    state.settings.push(settingRow({ key: 'tax.zatca.enabled', scope: 'platform', value: true }));

    const response = await patchSettings(
      tenantRequest('/api/v1/settings', {
        method: 'PATCH',
        body: { key: 'tax.zatca.enabled', value: true },
      }),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).data.setting).toMatchObject({
      value: true,
      source: 'company',
      blockedByPlatform: false,
    });

    // The platform withdraws the grant. The owner's stored value stays, but the
    // resolver stops honouring it and says why.
    const platformRow = state.settings.find(
      (row) => row.key === 'tax.zatca.enabled' && row.scope === 'platform',
    )!;
    platformRow.value = false;

    const after = (await (await getSettings(tenantRequest('/api/v1/settings'))).json()).data.settings;
    const zatca = after.find((s: any) => s.key === 'tax.zatca.enabled');
    expect(zatca).toMatchObject({ value: false, source: 'default', blockedByPlatform: true });
  });

  it('accepts an owner change to a setting the platform has not locked', async () => {
    seed();

    const response = await patchSettings(
      tenantRequest('/api/v1/settings', {
        method: 'PATCH',
        body: { key: 'pricing.pricesIncludeTax', value: false },
      }),
    );

    expect(response.status).toBe(200);
    const setting = (await response.json()).data.setting;
    expect(setting).toMatchObject({ value: false, source: 'company' });
    expect(state.settings.find((row) => row.key === 'pricing.pricesIncludeTax')).toMatchObject({
      scope: 'company',
      value: false,
      updated_by: 'user-cashier',
    });
  });

  it('records who changed the setting, and what it changed from', async () => {
    seed();
    state.settings.push(
      settingRow({
        company_id: 'company-1',
        key: 'catalog.numbering.mode',
        scope: 'company',
        value: 'automatic',
      }),
    );

    const response = await patchSettings(
      tenantRequest('/api/v1/settings', {
        method: 'PATCH',
        body: { key: 'catalog.numbering.mode', value: 'manual' },
      }),
    );

    expect(response.status).toBe(200);
    const entry = state.audits.at(-1);
    expect(entry).toMatchObject({
      action_code: 'settings.changed',
      entity_type: 'setting',
      actor_user_id: 'user-cashier',
    });
    expect(JSON.parse(String(entry?.before_json))).toMatchObject({
      key: 'catalog.numbering.mode',
      value: 'automatic',
    });
    expect(JSON.parse(String(entry?.after_json))).toMatchObject({
      key: 'catalog.numbering.mode',
      value: 'manual',
    });
  });

  it('rejects an unknown setting and a value of the wrong type', async () => {
    seed();

    const unknown = await patchSettings(
      tenantRequest('/api/v1/settings', { method: 'PATCH', body: { key: 'nope.nope', value: true } }),
    );
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error.code).toBe('UNKNOWN_SETTING');

    const wrongType = await patchSettings(
      tenantRequest('/api/v1/settings', {
        method: 'PATCH',
        body: { key: 'pricing.pricesIncludeTax', value: 'yes' },
      }),
    );
    expect(wrongType.status).toBe(400);
    expect((await wrongType.json()).error.code).toBe('INVALID_SETTING_VALUE');
  });
});

describe('the master panel sets the platform layer', () => {
  it('locks a value for the client and records the acting admin', async () => {
    seed();

    const response = await adminPatchSettings(
      adminRequest('PATCH', {
        key: 'pricing.pricesIncludeTax',
        value: true,
        reason: 'Egyptian pricing is inclusive',
      }),
      COMPANY,
    );

    expect(response.status).toBe(200);
    expect((await response.json()).data.setting).toMatchObject({
      value: true,
      source: 'platform',
    });

    expect(state.settings[0]).toMatchObject({ scope: 'platform', updated_by: 'admin-founder' });
    expect(state.actions).toHaveLength(1);
    expect(state.actions[0]).toMatchObject({
      admin_id: 'admin-founder',
      target_company_id: 'company-1',
      action: 'setting_changed',
      reason: 'Egyptian pricing is inclusive',
    });
  });

  it('grants ZATCA for one client without switching it on for them', async () => {
    seed();

    await adminPatchSettings(
      adminRequest('PATCH', { key: 'tax.zatca.enabled', value: true, reason: 'paid add-on' }),
      COMPANY,
    );

    const settings = (await (await adminGetSettings(adminRequest(), COMPANY)).json()).data.settings;
    const zatca = settings.find((s: any) => s.key === 'tax.zatca.enabled');
    // A grant is a permission: the client's own value is still off, and turning
    // it on is now theirs to do.
    expect(zatca).toMatchObject({ value: false, source: 'default', blockedByPlatform: false });

    // A different client is untouched: the row is scoped to company-1.
    expect(state.settings.every((row) => row.company_id === 'company-1')).toBe(true);
  });

  it('requires a reason', async () => {
    seed();
    const response = await adminPatchSettings(
      adminRequest('PATCH', { key: 'tax.zatca.enabled', value: true }),
      COMPANY,
    );
    expect(response.status).toBe(400);
    expect(state.actions).toHaveLength(0);
  });
});

describe('price and quantity overrides', () => {
  it('refuses an override while the option is off', async () => {
    seed();

    const response = await createOverride(
      tenantRequest('/api/v1/sale-overrides', {
        method: 'POST',
        body: { kind: 'price', originalValue: 100, newValue: 90 },
      }),
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('SETTING_DISABLED');
    expect(state.overrides).toHaveLength(0);
  });

  it('records who overrode what, from what, to what, and when', async () => {
    seed();
    state.settings.push(
      settingRow({ key: 'pos.saleOverride.enabled', scope: 'company', value: true }),
    );

    const response = await createOverride(
      tenantRequest('/api/v1/sale-overrides', {
        method: 'POST',
        body: { kind: 'quantity', originalValue: 2, newValue: 1, orderId: 'order-1', lineId: 'line-3', reason: 'damaged pack' },
      }),
    );

    expect(response.status).toBe(201);
    const record = (await response.json()).data.override;
    expect(record).toMatchObject({
      companyId: 'company-1',
      cashierUserId: 'user-cashier',
      kind: 'quantity',
      originalValue: 2,
      newValue: 1,
      orderId: 'order-1',
      lineId: 'line-3',
      reason: 'damaged pack',
    });
    expect(typeof record.occurredAt).toBe('string');
    expect(state.overrides).toHaveLength(1);
  });

  it('lists overrides only for a caller with audit.view', async () => {
    seed();
    state.overrides.push({
      _id: 'ov-1',
      company_id: 'company-1',
      branch_id: null,
      order_id: 'order-1',
      line_id: 'line-1',
      cashier_user_id: 'user-cashier',
      kind: 'price',
      original_value: 100,
      new_value: 90,
      reason: null,
      device_id: null,
      occurred_at: new Date('2026-03-01T10:00:00.000Z'),
    });

    const refused = await listOverrides(tenantRequest('/api/v1/sale-overrides'));
    expect(refused.status).toBe(403);

    const allowed = await listOverrides(
      tenantRequest('/api/v1/sale-overrides', { roles: ['audit.view'] }),
    );
    expect(allowed.status).toBe(200);
    expect((await allowed.json()).data.overrides).toHaveLength(1);
  });
});
