/**
 * "If the owner changes something it must show up in the master immediately."
 *
 * The claim is not that a job copies it fast. It is that there is no copy: the
 * master reads the tenant's own row when it is asked. This test proves it by
 * changing the setting through the tenant's own endpoint and then reading the
 * master's account detail, with nothing in between.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const db = vi.hoisted(() => {
  const collections = new Map<string, Record<string, unknown>[]>();
  const get = (name: string) => {
    if (!collections.has(name)) collections.set(name, []);
    return collections.get(name)!;
  };
  const matches = (doc: Record<string, unknown>, filter: Record<string, unknown>) =>
    Object.entries(filter).every(([key, value]) => {
      if (value && typeof value === 'object' && '$ne' in (value as object)) {
        return doc[key] !== (value as { $ne: unknown }).$ne;
      }
      return doc[key] === value;
    });

  return {
    get,
    reset: () => collections.clear(),
    collection: (name: string) => ({
      findOne: async (filter: Record<string, unknown> = {}) =>
        get(name).find((doc) => matches(doc, filter)) ?? null,
      find: (filter: Record<string, unknown> = {}) => ({
        toArray: async () => get(name).filter((doc) => matches(doc, filter)),
      }),
      updateOne: async (
        filter: Record<string, unknown>,
        update: { $set?: Record<string, unknown>; $setOnInsert?: Record<string, unknown> },
        options?: { upsert?: boolean },
      ) => {
        const rows = get(name);
        const index = rows.findIndex((doc) => matches(doc, filter));
        if (index >= 0) {
          rows[index] = { ...rows[index], ...(update.$set ?? {}) };
        } else if (options?.upsert) {
          rows.push({ ...filter, ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) });
        }
        return { acknowledged: true };
      },
    }),
  };
});

vi.mock('../../../../lib/cloud-db', () => ({ getMongoDb: async () => db }));
vi.mock('../../../../lib/audit-log', () => ({ recordAuditEntry: async () => undefined }));
vi.mock('../../../../lib/rbac', () => ({ requirePlatformAdmin: async () => undefined }));
vi.mock('../../../../lib/license-repository', () => ({
  MongoLicenseRepository: class {
    public async findActiveByCompany() {
      return null;
    }
  },
}));
vi.mock('../../../../lib/backup/rolling-backup', () => ({
  triggerSettingsChangeBackup: async () => undefined,
}));

const { PUT: putReceipt } = await import('../../v1/settings/receipt/route');
const { GET: getAccount } = await import('./[companyId]/route');
const { tenantToken } = await import('../../../../test-support/auth-token');

const COMPANY_ID = 'company-a';

beforeEach(() => {
  db.reset();
  db.get('companies').push({
    _id: COMPANY_ID,
    slug: 'abu-tarek',
    name: 'Abu Tarek Market',
    business_type: 'grocery',
    created_at: new Date('2026-01-01T00:00:00.000Z'),
  });
  db.get('subscriptions').push({ _id: 'sub-a', company_id: COMPANY_ID, status: 'trial' });
});

function tenantRequest(body: unknown): NextRequest {
  return new NextRequest('http://abu-tarek.localhost:3001/api/v1/settings/receipt', {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      // The session was opened on this client's link, and the install names it.
      'x-tenant-slug': 'abu-tarek',
      authorization: `Bearer ${tenantToken(['settings.receipt.edit'], {
        companyId: COMPANY_ID,
        tenantSlug: 'abu-tarek',
      })}`,
    },
    body: JSON.stringify(body),
  });
}

function masterRequest(): NextRequest {
  return new NextRequest(`http://localhost/api/platform-admin/accounts/${COMPANY_ID}`, {
    headers: { authorization: 'Bearer platform-admin-token' },
  });
}

describe('an owner change is in the master on the next read', () => {
  it('shows the tenant default before anything is changed', async () => {
    const response = await getAccount(masterRequest(), { params: Promise.resolve({ companyId: COMPANY_ID }) });
    const body = (await response.json()) as { data: { account: { receiptSettings: { fontFamily: string; fontSize: number } } } };

    expect(body.data.account.receiptSettings).toMatchObject({ fontFamily: 'A', fontSize: 1 });
  });

  it('reflects the owner change immediately, with no step in between', async () => {
    const putResponse = await putReceipt(tenantRequest({ fontFamily: 'B', fontSize: 3 }));
    expect(putResponse.status).toBe(200);

    const response = await getAccount(masterRequest(), { params: Promise.resolve({ companyId: COMPANY_ID }) });
    const body = (await response.json()) as {
      data: { account: { receiptSettings: { fontFamily: string; fontSize: number; updatedByUserId: string | null } } };
    };

    expect(body.data.account.receiptSettings).toMatchObject({ fontFamily: 'B', fontSize: 3 });
    // The tenant's row is the master's answer: one record, read twice.
    expect(db.get('receipt_settings')).toHaveLength(1);
  });

  it('is the same row the tenant reads back for its own print service', async () => {
    await putReceipt(tenantRequest({ fontFamily: 'B', fontSize: 2 }));
    const row = db.get('receipt_settings')[0];
    expect(row.company_id).toBe(COMPANY_ID);
    expect(row.font_family).toBe('B');
    expect(row.font_size).toBe(2);
  });
});
