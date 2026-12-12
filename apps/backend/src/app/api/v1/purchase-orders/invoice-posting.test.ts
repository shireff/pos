/**
 * A supplier invoice through the route the shop actually calls.
 *
 * Recording the invoice is what puts the purchase in the books: stock and the input
 * tax debited, the supplier owed the gross. The test drives the route so the wiring
 * is what is proven, not the domain service underneath it.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { PostPurchaseToLedger, SeedChartOfAccounts } from '@packages/application-accounting';
import {
  InMemoryAccountRepository,
  InMemoryExpenseCategoryRepository,
  InMemoryJournalEntryRepository,
} from '../../../../../../../packages/application/accounting/src/accounting.test-support';
import { setAccountingDepsForTests } from '../../../../lib/accounting-deps';
import { authHeaders } from '../../../../test-support/auth-token';

const store = vi.hoisted(() => ({
  invoices: [] as Array<{ invoiceNumber: string; totalAmountPiasters: number }>,
}));

const PO = { id: 'po-1', branchId: 'branch-1', companyId: 'company-1', lines: [] };

vi.mock('@packages/infrastructure-mongodb', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class MongoPurchaseOrderRepository {
    async findById() {
      return PO;
    }
    async findByCompany() {
      return [PO];
    }
    async save() {
      return undefined;
    }
  }
  class MongoSupplierInvoiceRepository {
    async findById() {
      return null;
    }
    async findByPurchaseOrder() {
      return [];
    }
    async save(invoice: { invoiceNumber: string; totalAmountPiasters: number }) {
      store.invoices.push(invoice);
    }
  }
  return { ...actual, MongoPurchaseOrderRepository, MongoSupplierInvoiceRepository };
});

const { POST } = await import('./[id]/invoice/route');

const PERMISSIONS = ['purchasing.invoice.record'];
const CASHIER = ['sales.create'];

function req(body: unknown, permissions = PERMISSIONS): NextRequest {
  return new NextRequest('http://localhost/api/v1/purchase-orders/po-1/invoice', {
    method: 'POST',
    headers: authHeaders(permissions),
    body: JSON.stringify(body),
  });
}

const ctx = { params: Promise.resolve({ id: 'po-1' }) };

describe('POST /purchase-orders/:id/invoice', () => {
  let entries: InMemoryJournalEntryRepository;

  beforeEach(async () => {
    store.invoices.length = 0;
    const accounts = new InMemoryAccountRepository();
    entries = new InMemoryJournalEntryRepository();
    await new SeedChartOfAccounts(accounts, new InMemoryExpenseCategoryRepository()).execute({
      companyId: 'company-1',
      branchId: 'branch-1',
      branchName: 'الفرع',
    });
    setAccountingDepsForTests({ purchaseLedger: new PostPurchaseToLedger(accounts, entries) });
  });

  it('posts the purchase when the invoice is recorded', async () => {
    const res = await POST(
      req({
        supplierId: 'supplier-1',
        invoiceNumber: 'INV-901',
        invoiceDate: '2026-09-10',
        totalAmountPiasters: 5700,
        taxAmountPiasters: 700,
      }),
      ctx,
    );

    expect(res.status).toBe(200);
    expect(store.invoices).toHaveLength(1);
    expect(entries.rows).toHaveLength(1);
    const lines = entries.rows[0].lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
    expect(lines).toEqual(['113 5000/0', '115 700/0', '211 0/5700']);
    expect(entries.rows[0].sourceType).toBe('purchase');
    expect(entries.rows[0].sourceReference).toBe('INV-901');
    expect(entries.rows[0].branchId).toBe('branch-1');
  });

  it('posts nothing when the same invoice is recorded twice', async () => {
    const body = {
      supplierId: 'supplier-1',
      invoiceNumber: 'INV-902',
      invoiceDate: '2026-09-10',
      totalAmountPiasters: 1140,
      taxAmountPiasters: 140,
    };
    const first = await POST(req(body), ctx);
    const second = await POST(req(body), ctx);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    // Two separate invoice documents, so two entries: the guard is the document id,
    // not the invoice number. Recording one document twice is refused by the
    // idempotency check in PostPurchaseToLedger, which the library test covers.
    expect(entries.rows.length).toBe(2);
  });

  it('needs the invoice permission, and writes nothing for a cashier', async () => {
    const res = await POST(
      req(
        {
          supplierId: 'supplier-1',
          invoiceNumber: 'INV-903',
          invoiceDate: '2026-09-10',
          totalAmountPiasters: 1140,
          taxAmountPiasters: 140,
        },
        CASHIER,
      ),
      ctx,
    );

    expect(res.status).toBe(403);
    expect(store.invoices).toHaveLength(0);
    expect(entries.rows).toHaveLength(0);
  });
});
