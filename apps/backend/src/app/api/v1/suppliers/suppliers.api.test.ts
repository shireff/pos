/**
 * The supplier lifecycle through the API: add, edit, delete, restore.
 *
 * The rules under test are the ones the shop asked for: the cash supplier is
 * refused by the server, a supplier a purchase names is archived rather than
 * destroyed, and adding or deleting one needs the purchasing permission rather
 * than any signed-in cashier.
 *
 * Repositories are in-memory stand-ins, so no MongoDB is needed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { Supplier } from '@packages/domain-purchasing';

const store = vi.hoisted(() => ({
  byId: new Map<string, unknown>(),
  used: new Set<string>(),
  removed: [] as string[],
}));

vi.mock('@packages/infrastructure-mongodb', () => {
  class MongoSupplierRepository {
    async findById(id: string) {
      return store.byId.get(id) ?? null;
    }
    async findByCompany() {
      return [...store.byId.values()];
    }
    async findByPhone() {
      return null;
    }
    async findCash() {
      return null;
    }
    async save(supplier: { id: string }) {
      store.byId.set(supplier.id, supplier);
    }
    async remove(id: string) {
      store.removed.push(id);
      store.byId.delete(id);
    }
  }
  class MongoSupplierUsageRepository {
    async usage(id: string) {
      const isUsed = store.used.has(id);
      return { documents: isUsed ? 2 : 0, isUsed };
    }
  }
  class MongoSupplierLedgerEntryRepository {
    async findBySupplier() {
      return [];
    }
    async append() {
      return undefined;
    }
    async countBySupplier() {
      return 0;
    }
  }
  class MongoSupplierPriceHistoryRepository {
    async findBySupplier() {
      return [];
    }
    async save() {
      return undefined;
    }
  }
  return {
    MongoSupplierRepository,
    MongoSupplierUsageRepository,
    MongoSupplierLedgerEntryRepository,
    MongoSupplierPriceHistoryRepository,
  };
});

const { GET, POST } = await import('./route');
const { GET: GET_ONE, PATCH, DELETE } = await import('./[id]/route');
const { POST: RESTORE } = await import('./[id]/restore/route');
const { POST: BULK } = await import('./bulk-archive/route');
import { authHeaders } from '../../../../test-support/auth-token';

const OWNER = ['purchasing.supplier.view', 'purchasing.supplier.manage'];
const CASHIER = ['sales.create', 'sales.view', 'customers.view'];

function req(
  url: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  permissions: string[],
  body?: unknown,
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: authHeaders(permissions),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function ctx(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

const base = 'http://localhost/api/v1/suppliers';

beforeEach(() => {
  store.byId.clear();
  store.used.clear();
  store.removed.length = 0;
});

describe('adding a supplier', () => {
  it('creates one for a user who may manage suppliers', async () => {
    const res = await POST(
      req(base, 'POST', OWNER, {
        name: { ar: 'شركة النور', en: 'Al Noor' },
        phone: '+201000000111',
        taxId: 'TAX-77',
      }),
    );

    expect(res.status).toBe(201);
    const json = (await res.json()) as { data: { id: string; name: { ar: string }; isCash: boolean; phone: string } };
    expect(json.data.name.ar).toBe('شركة النور');
    expect(json.data.phone).toBe('+201000000111');
    expect(json.data.isCash).toBe(false);
    expect(store.byId.size).toBe(1);
  });

  it('refuses a cashier', async () => {
    const res = await POST(
      req(base, 'POST', CASHIER, { name: { ar: 'مورد' }, phone: '+201000000112' }),
    );

    expect(res.status).toBe(403);
    const json = (await res.json()) as { error: { code: string; permissionCode?: string } };
    expect(json.error.code).toBe('FORBIDDEN');
    expect(json.error.permissionCode).toBe('purchasing.supplier.manage');
    expect(store.byId.size).toBe(0);
  });
});

describe('editing a supplier', () => {
  it('changes the fields that were sent', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'قديم' },
      phone: '+201000000113',
    });
    store.byId.set(supplier.id, supplier);

    const res = await PATCH(
      req(`${base}/${supplier.id}`, 'PATCH', OWNER, { name: { ar: 'جديد' }, paymentTermsDays: 30 }),
      ctx(supplier.id),
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { name: { ar: string }; paymentTermsDays: number } };
    expect(json.data.name.ar).toBe('جديد');
    expect(json.data.paymentTermsDays).toBe(30);
  });

  it('refuses to edit the cash supplier', async () => {
    const cash = Supplier.createCash({ companyId: 'company-1' });
    store.byId.set(cash.id, cash);

    const res = await PATCH(
      req(`${base}/${cash.id}`, 'PATCH', OWNER, { name: { ar: 'اسم آخر' } }),
      ctx(cash.id),
    );

    expect(res.status).toBe(409);
    const json = (await res.json()) as { error: { code: string } };
    expect(json.error.code).toBe('SUPPLIER_IS_SYSTEM');
    expect(cash.name.ar).toBe('مورد نقدي');
  });
});

describe('deleting a supplier', () => {
  it('removes one that nothing refers to', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد' },
      phone: '+201000000114',
    });
    store.byId.set(supplier.id, supplier);

    const res = await DELETE(req(`${base}/${supplier.id}`, 'DELETE', OWNER), ctx(supplier.id));

    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { outcome: string; supplier: unknown } };
    expect(json.data.outcome).toBe('deleted');
    expect(json.data.supplier).toBeNull();
    expect(store.removed).toEqual([supplier.id]);
  });

  it('archives one a purchase names, so the purchase still reads who it was bought from', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد' },
      phone: '+201000000115',
    });
    store.byId.set(supplier.id, supplier);
    store.used.add(supplier.id);

    const res = await DELETE(req(`${base}/${supplier.id}`, 'DELETE', OWNER), ctx(supplier.id));

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { outcome: string; supplier: { id: string; isArchived: boolean; isSelectable: boolean } };
    };
    expect(json.data.outcome).toBe('archived');
    expect(json.data.supplier.id).toBe(supplier.id);
    expect(json.data.supplier.isArchived).toBe(true);
    expect(json.data.supplier.isSelectable).toBe(false);
    expect(store.removed).toEqual([]);
  });

  it('refuses the cash supplier even when nothing refers to it', async () => {
    const cash = Supplier.createCash({ companyId: 'company-1' });
    store.byId.set(cash.id, cash);

    const res = await DELETE(req(`${base}/${cash.id}`, 'DELETE', OWNER), ctx(cash.id));

    expect(res.status).toBe(409);
    const json = (await res.json()) as { error: { code: string } };
    expect(json.error.code).toBe('SUPPLIER_IS_SYSTEM');
    expect(store.removed).toEqual([]);
    expect(store.byId.has(cash.id)).toBe(true);
  });

  it('refuses the cash supplier inside a bulk request and still deletes the rest', async () => {
    const cash = Supplier.createCash({ companyId: 'company-1' });
    const vendor = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد' },
      phone: '+201000000116',
    });
    store.byId.set(cash.id, cash);
    store.byId.set(vendor.id, vendor);

    const res = await BULK(
      req(`${base}/bulk-archive`, 'POST', OWNER, { supplierIds: [cash.id, vendor.id] }),
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: Array<{ supplierId: string; outcome: string }> };
    expect(json.data).toEqual([
      { supplierId: cash.id, outcome: 'refused', code: 'SUPPLIER_IS_SYSTEM' },
      { supplierId: vendor.id, outcome: 'deleted' },
    ]);
    expect(store.removed).toEqual([vendor.id]);
    expect(store.byId.has(cash.id)).toBe(true);
  });
});

describe('restoring an archived supplier', () => {
  it('puts it back in the list', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد' },
      phone: '+201000000117',
    });
    supplier.archive();
    store.byId.set(supplier.id, supplier);

    const res = await RESTORE(req(`${base}/${supplier.id}/restore`, 'POST', OWNER), ctx(supplier.id));

    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { isArchived: boolean; isSelectable: boolean } };
    expect(json.data.isArchived).toBe(false);
    expect(json.data.isSelectable).toBe(true);
  });
});

describe('reading suppliers', () => {
  it('lists them with the fields a screen reads, not the aggregate internals', async () => {
    store.byId.set('supplier-1', Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد' },
      phone: '+201000000118',
    }));

    const res = await GET(req(base, 'GET', OWNER));

    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: Array<Record<string, unknown>> };
    expect(json.data[0].name).toEqual({ ar: 'مورد' });
    expect(json.data[0].phone).toBe('+201000000118');
    expect(json.data[0]._name).toBeUndefined();
    expect(json.data[0].isCash).toBe(false);
  });

  it('refuses a cashier the list', async () => {
    const res = await GET(req(base, 'GET', CASHIER));

    expect(res.status).toBe(403);
  });

  it('reads one supplier with its recent history beside it', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد' },
      phone: '+201000000119',
    });
    store.byId.set(supplier.id, supplier);

    const res = await GET_ONE(req(`${base}/${supplier.id}`, 'GET', OWNER), ctx(supplier.id));

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { id: string; name: { ar: string }; recentLedgerEntries: unknown[]; recentPriceHistory: unknown[] };
    };
    expect(json.data.id).toBe(supplier.id);
    expect(json.data.name.ar).toBe('مورد');
    expect(json.data.recentLedgerEntries).toEqual([]);
    expect(json.data.recentPriceHistory).toEqual([]);
  });
});
