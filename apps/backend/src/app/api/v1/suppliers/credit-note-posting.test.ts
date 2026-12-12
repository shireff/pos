/**
 * A supplier credit note through the route the shop actually calls.
 *
 * The point of this test is that the note reaches the books from the API, not only
 * from a domain service: the subledger row and the journal entry are written by one
 * request, and a note whose tax is larger than the note itself is refused before
 * either of them exists.
 *
 * Mongo is replaced with in-memory stand-ins; the posting is the real one.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { Supplier } from '@packages/domain-purchasing';
import { PostPurchaseToLedger, SeedChartOfAccounts } from '@packages/application-accounting';
import { setAccountingDepsForTests } from '../../../../lib/accounting-deps';
import {
  InMemoryAccountRepository,
  InMemoryExpenseCategoryRepository,
  InMemoryJournalEntryRepository,
} from '../../../../../../../packages/application/accounting/src/accounting.test-support';
import { authHeaders } from '../../../../test-support/auth-token';

const store = vi.hoisted(() => ({
  suppliers: new Map<string, unknown>(),
  ledgerRows: [] as Array<{ eventType: string; amountPiasters: number; referenceId: string | null }>,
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
    async append(entry: { eventType: string; amountPiasters: number; referenceId: string | null }) {
      store.ledgerRows.push(entry);
    }
    async countBySupplier() {
      return 0;
    }
  }
  return { ...actual, MongoSupplierRepository, MongoSupplierLedgerEntryRepository };
});

const { POST } = await import('./[id]/credit-notes/route');

const OWNER = ['purchasing.supplier.view', 'purchasing.supplier.manage'];
const CASHIER = ['sales.create'];

function req(supplierId: string, permissions: string[], body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/suppliers/${supplierId}/credit-notes`, {
    method: 'POST',
    headers: authHeaders(permissions),
    body: JSON.stringify(body),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe('POST /suppliers/:id/credit-notes', () => {
  let accounts: InMemoryAccountRepository;
  let entries: InMemoryJournalEntryRepository;

  beforeEach(async () => {
    store.ledgerRows.length = 0;
    accounts = new InMemoryAccountRepository();
    entries = new InMemoryJournalEntryRepository();
    await new SeedChartOfAccounts(accounts, new InMemoryExpenseCategoryRepository()).execute({
      companyId: 'company-1',
      branchId: 'branch-1',
      branchName: 'الفرع',
    });
    setAccountingDepsForTests({ purchaseLedger: new PostPurchaseToLedger(accounts, entries) });
  });

  it('posts the return in the same request that records the note', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد الألبان' },
      phone: '+201000000701',
    });
    store.suppliers.set(supplier.id, supplier);

    const res = await POST(
      req(supplier.id, OWNER, {
        amountPiasters: 5700,
        taxAmountPiasters: 700,
        referenceNumber: 'CN-2026-14',
        reason: 'بضاعة رجعت للمورد',
      }),
      ctx(supplier.id),
    );

    expect(res.status).toBe(201);
    expect(store.ledgerRows).toHaveLength(1);
    expect(entries.rows).toHaveLength(1);
    const lines = entries.rows[0].lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
    expect(lines).toEqual(['45 0/5000', '115 0/700', '211 5700/0']);
    expect(entries.rows[0].sourceType).toBe('purchase_return');
    expect(entries.rows[0].sourceReference).toBe('CN-2026-14');
  });

  it('puts the return in the branch the request names, so the branch report shows it', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد الألبان' },
      phone: '+201000000705',
    });
    store.suppliers.set(supplier.id, supplier);

    const res = await POST(
      req(supplier.id, OWNER, {
        amountPiasters: 1140,
        taxAmountPiasters: 140,
        branchId: 'branch-2',
        reason: 'بضاعة رجعت',
      }),
      ctx(supplier.id),
    );

    expect(res.status).toBe(201);
    expect(entries.rows[0].branchId).toBe('branch-2');
  });

  it('takes the whole note as net when the note states no tax', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد ورق' },
      phone: '+201000000702',
    });
    store.suppliers.set(supplier.id, supplier);

    const res = await POST(
      req(supplier.id, OWNER, { amountPiasters: 2000, reason: 'فرق سعر' }),
      ctx(supplier.id),
    );

    expect(res.status).toBe(201);
    const lines = entries.rows[0].lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
    expect(lines).toEqual(['45 0/2000', '211 2000/0']);
  });

  it('refuses a note whose tax is larger than the note, and writes nothing', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد بلاستيك' },
      phone: '+201000000703',
    });
    store.suppliers.set(supplier.id, supplier);

    const res = await POST(
      req(supplier.id, OWNER, { amountPiasters: 500, taxAmountPiasters: 900, reason: 'خطأ' }),
      ctx(supplier.id),
    );

    expect(res.status).toBe(400);
    expect(store.ledgerRows).toHaveLength(0);
    expect(entries.rows).toHaveLength(0);
  });

  it('needs the supplier permission, and posts nothing for a cashier', async () => {
    const supplier = Supplier.create({
      companyId: 'company-1',
      name: { ar: 'مورد' },
      phone: '+201000000704',
    });
    store.suppliers.set(supplier.id, supplier);

    const res = await POST(
      req(supplier.id, CASHIER, { amountPiasters: 1000, reason: 'محاولة' }),
      ctx(supplier.id),
    );

    expect(res.status).toBe(403);
    expect(store.ledgerRows).toHaveLength(0);
    expect(entries.rows).toHaveLength(0);
  });
});
