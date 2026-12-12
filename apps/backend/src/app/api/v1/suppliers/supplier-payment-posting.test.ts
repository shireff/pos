/**
 * A supplier payment through the route the shop calls.
 *
 * The payment settles the gross, and the gross is made of three numbers: what left
 * the bank, what was withheld for the tax authority, and the discount the supplier
 * allowed. All four reach the books and the subledger row, and a payment whose parts
 * do not add up never reaches either.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { Supplier } from '@packages/domain-purchasing';
import { PostPurchaseToLedger, SeedChartOfAccounts } from '@packages/application-accounting';
import {
  InMemoryAccountRepository,
  InMemoryExpenseCategoryRepository,
  InMemoryJournalEntryRepository,
} from '../../../../../../../packages/application/accounting/src/accounting.test-support';
import { setAccountingDepsForTests } from '../../../../lib/accounting-deps';
import { authHeaders } from '../../../../test-support/auth-token';

const store = vi.hoisted(() => ({
  suppliers: new Map<string, unknown>(),
  rows: [] as Array<Record<string, unknown>>,
}));

vi.mock('@packages/infrastructure-mongodb', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class MongoSupplierRepository {
    async findById(id: string) {
      return store.suppliers.get(id) ?? null;
    }
    async findByCompany() {
      return [...store.suppliers.values()];
    }
    async findByPhone() {
      return null;
    }
    async findCash() {
      return null;
    }
    async save() {
      return undefined;
    }
    async remove() {
      return undefined;
    }
  }
  class MongoSupplierLedgerEntryRepository {
    async findBySupplier() {
      return [];
    }
    async append(entry: Record<string, unknown>) {
      store.rows.push(entry);
    }
    async countBySupplier() {
      return 0;
    }
  }
  return { ...actual, MongoSupplierRepository, MongoSupplierLedgerEntryRepository };
});

const { POST } = await import('./[id]/payments/route');

const OWNER = ['purchasing.supplier.view', 'purchasing.supplier.manage'];

function req(supplierId: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/suppliers/${supplierId}/payments`, {
    method: 'POST',
    headers: authHeaders(OWNER),
    body: JSON.stringify(body),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe('POST /suppliers/:id/payments', () => {
  let entries: InMemoryJournalEntryRepository;
  let supplierId: string;

  beforeEach(async () => {
    store.rows.length = 0;
    const accounts = new InMemoryAccountRepository();
    entries = new InMemoryJournalEntryRepository();
    const seed = new SeedChartOfAccounts(accounts, new InMemoryExpenseCategoryRepository());
    await seed.execute({ companyId: 'company-1', branchId: 'branch-1', branchName: 'الفرع' });
    await seed.execute({ companyId: 'company-1', branchId: 'branch-3', branchName: 'فرع تاني' });
    setAccountingDepsForTests({ purchaseLedger: new PostPurchaseToLedger(accounts, entries) });
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد الألبان' },
      phone: '+201000000801',
    });
    supplierId = supplier.id;
    store.suppliers.set(supplier.id, supplier);
  });

  it('clears the supplier in full and keeps withholding and the discount on their own accounts', async () => {
    const res = await POST(
      req(supplierId, {
        grossSettledPiasters: 10000,
        amountPiasters: 9700,
        withheldTaxPiasters: 200,
        discountPiasters: 100,
        paymentMethod: 'bank_transfer',
        branchId: 'branch-1',
        referenceNumber: 'PAY-9',
      }),
      ctx(supplierId),
    );

    expect(res.status).toBe(201);
    expect(entries.rows).toHaveLength(1);
    const lines = entries.rows[0].lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
    expect(lines).toEqual(['211 10000/0', '1111.1 0/9700', '216 0/200', '46 0/100']);
    expect(entries.rows[0].sourceType).toBe('supplier_payment');
  });

  it('stores the parts as numbers on the subledger row, not only in the note', async () => {
    await POST(
      req(supplierId, {
        grossSettledPiasters: 10000,
        amountPiasters: 9700,
        withheldTaxPiasters: 200,
        discountPiasters: 100,
        paymentMethod: 'cash',
        branchId: 'branch-1',
        referenceNumber: 'PAY-10',
      }),
      ctx(supplierId),
    );

    expect(store.rows).toHaveLength(1);
    const row = store.rows[0];
    expect(row.amountPiasters).toBe(-10000);
    expect(row.withheldTaxPiasters).toBe(200);
    expect(row.discountPiasters).toBe(100);
  });

  it('posts a plain payment with no withholding and no discount', async () => {
    const res = await POST(
      req(supplierId, {
        grossSettledPiasters: 5000,
        amountPiasters: 5000,
        paymentMethod: 'cash',
        branchId: 'branch-1',
      }),
      ctx(supplierId),
    );

    expect(res.status).toBe(201);
    const lines = entries.rows[0].lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
    expect(lines).toEqual(['211 5000/0', '1111.1 0/5000']);
  });

  it('refuses a payment whose parts do not add up, and writes nothing', async () => {
    const res = await POST(
      req(supplierId, {
        grossSettledPiasters: 10000,
        amountPiasters: 9700,
        withheldTaxPiasters: 100,
        discountPiasters: 100,
        paymentMethod: 'cash',
        branchId: 'branch-1',
      }),
      ctx(supplierId),
    );

    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { code: string; message: string } };
    expect(json.error.code).toBe('VALIDATION_ERROR');
    expect(json.error.message).toContain('does not add up');
    expect(store.rows).toHaveLength(0);
    expect(entries.rows).toHaveLength(0);
  });

  it('names the branch the money left', async () => {
    await POST(
      req(supplierId, {
        grossSettledPiasters: 2000,
        amountPiasters: 2000,
        paymentMethod: 'cash',
        branchId: 'branch-3',
      }),
      ctx(supplierId),
    );

    expect(store.rows[0].branchId).toBe('branch-3');
    expect(entries.rows[0].branchId).toBe('branch-3');
  });
});
