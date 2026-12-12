/**
 * A supplier invoice and a supplier credit note, through the write path that
 * actually runs in the API.
 *
 * The decorators are what the routes hand to the purchasing commands, so this
 * drives the decorators rather than the posting classes: if the route wiring is
 * wrong, these tests fail even when the domain is right.
 */
import { describe, expect, it } from 'vitest';
import { SupplierInvoice, SupplierLedgerEntry } from '@packages/domain-purchasing';
import { PostPurchaseToLedger, SeedChartOfAccounts } from '@packages/application-accounting';
import {
  InMemoryAccountRepository,
  InMemoryExpenseCategoryRepository,
  InMemoryJournalEntryRepository,
} from '../../../../packages/application/accounting/src/accounting.test-support';
import {
  LedgerPostingSupplierInvoiceRepository,
  LedgerPostingSupplierLedgerRepository,
  creditNoteToReturnPosting,
  invoiceToPurchasePosting,
} from './accounting-purchase-ledger';

const COMPANY = 'company-1';
const BRANCH = 'branch-1';

async function books(): Promise<{
  accounts: InMemoryAccountRepository;
  entries: InMemoryJournalEntryRepository;
  ledger: PostPurchaseToLedger;
}> {
  const accounts = new InMemoryAccountRepository();
  const entries = new InMemoryJournalEntryRepository();
  await new SeedChartOfAccounts(accounts, new InMemoryExpenseCategoryRepository()).execute({
    companyId: COMPANY,
    branchId: BRANCH,
    branchName: 'الفرع',
  });
  return { accounts, entries, ledger: new PostPurchaseToLedger(accounts, entries) };
}

function invoice(total: number, tax: number): SupplierInvoice {
  return SupplierInvoice.create({
    companyId: COMPANY,
    purchaseOrderId: 'po-1',
    supplierId: 'supplier-1',
    invoiceNumber: 'INV-77',
    invoiceDate: '2026-09-01',
    totalAmountPiasters: total,
    taxAmountPiasters: tax,
    attachmentUrl: null,
  });
}

describe('a supplier invoice reaches the books', () => {
  it('debits stock and the input tax, and credits what the supplier is owed', async () => {
    const { entries, ledger } = await books();
    const po = { id: 'po-1', branchId: BRANCH } as never;
    const saved: SupplierInvoice[] = [];
    const repo = new LedgerPostingSupplierInvoiceRepository(
      { findById: async () => null, findByPurchaseOrder: async () => [], save: async (i) => void saved.push(i) },
      { findById: async () => po, findByCompany: async () => [po], save: async () => {} } as never,
      ledger,
    );

    await repo.save(invoice(5700, 700));

    expect(saved).toHaveLength(1);
    expect(entries.rows).toHaveLength(1);
    const lines = entries.rows[0].lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
    // 5000 of goods and 700 of tax debited, 5700 owed to the supplier.
    expect(lines).toEqual(['113 5000/0', '115 700/0', '211 0/5700']);
    expect(entries.rows[0].sourceType).toBe('purchase');
  });

  it('posts nothing the second time the same invoice is saved', async () => {
    const { entries, ledger } = await books();
    const po = { id: 'po-1', branchId: BRANCH } as never;
    const repo = new LedgerPostingSupplierInvoiceRepository(
      { findById: async () => null, findByPurchaseOrder: async () => [], save: async () => {} },
      { findById: async () => po, findByCompany: async () => [po], save: async () => {} } as never,
      ledger,
    );

    const once = invoice(5700, 700);
    await repo.save(once);
    await repo.save(once);

    expect(entries.rows).toHaveLength(1);
  });

  it('takes the total as the supplier wrote it and never recomputes the tax', async () => {
    const { ledger } = await books();
    const posting = invoiceToPurchasePosting(invoice(5700, 700), { branchId: BRANCH } as never);
    expect(posting.netPiasters).toBe(5000);
    expect(posting.taxPiasters).toBe(700);
    expect(posting.totalPiasters).toBe(5700);
    expect(posting.branchId).toBe(BRANCH);
  });
});

describe('a supplier credit note reaches the books as a purchase return', () => {
  it('relieves the supplier, takes the goods out through the contra account and the tax back off', async () => {
    const { entries, ledger } = await books();
    const appended: SupplierLedgerEntry[] = [];
    const repo = new LedgerPostingSupplierLedgerRepository(
      {
        findBySupplier: async () => [],
        countBySupplier: async () => 0,
        append: async (e) => void appended.push(e),
      },
      ledger,
      700,
    );

    const note = SupplierLedgerEntry.create({
      supplierId: 'supplier-1',
      companyId: COMPANY,
      eventType: 'credit_note',
      amountPiasters: -5700,
      referenceType: 'CreditNote',
      referenceId: 'CN-9',
      notes: 'بضاعة تالفة رجعت للمورد',
      occurredAt: '2026-09-04T09:00:00.000Z',
    });
    await repo.append(note);

    expect(appended).toHaveLength(1);
    expect(entries.rows).toHaveLength(1);
    const lines = entries.rows[0].lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
    // 5700 off the supplier, 5000 out through مردودات المشتريات, 700 of tax back off.
    expect(lines).toEqual(['45 0/5000', '115 0/700', '211 5700/0']);
    expect(entries.rows[0].sourceType).toBe('purchase_return');
    expect(entries.rows[0].sourceReference).toBe('CN-9');
  });

  it('carries the branch the note belongs to', async () => {
    const posting = creditNoteToReturnPosting(
      SupplierLedgerEntry.create({
        supplierId: 'supplier-1',
        companyId: COMPANY,
        eventType: 'credit_note',
        amountPiasters: -1140,
        referenceType: 'CreditNote',
        referenceId: 'CN-12',
        notes: 'مرتجع',
        occurredAt: '2026-09-08T09:00:00.000Z',
      }),
      140,
      'branch-2',
    );
    expect(posting.branchId).toBe('branch-2');
    expect(posting.netPiasters).toBe(1000);
    expect(posting.taxPiasters).toBe(140);
  });

  it('reads a note that states no tax as a net return', async () => {
    const { ledger } = await books();
    const posting = creditNoteToReturnPosting(
      SupplierLedgerEntry.create({
        supplierId: 'supplier-1',
        companyId: COMPANY,
        eventType: 'credit_note',
        amountPiasters: -2000,
        referenceType: 'CreditNote',
        referenceId: 'CN-10',
        notes: null,
        occurredAt: '2026-09-05T09:00:00.000Z',
      }),
      0,
    );
    expect(posting.netPiasters).toBe(2000);
    expect(posting.taxPiasters).toBe(0);
    expect(posting.totalPiasters).toBe(2000);
    // The reason is on the entry even when the note carries none.
    expect(posting.reason.length).toBeGreaterThan(0);
    await expect(ledger.postPurchaseReturn(posting)).resolves.toMatchObject({ posted: true });
  });

  it('refuses a note whose tax is larger than the note itself', async () => {
    const { entries, ledger } = await books();
    const repo = new LedgerPostingSupplierLedgerRepository(
      { findBySupplier: async () => [], countBySupplier: async () => 0, append: async () => {} },
      ledger,
      900,
    );
    const note = SupplierLedgerEntry.create({
      supplierId: 'supplier-1',
      companyId: COMPANY,
      eventType: 'credit_note',
      amountPiasters: -500,
      referenceType: 'CreditNote',
      referenceId: 'CN-11',
      notes: 'خطأ في الفاتورة',
      occurredAt: '2026-09-06T09:00:00.000Z',
    });
    await expect(repo.append(note)).rejects.toThrow();
    expect(entries.rows).toHaveLength(0);
  });

});

describe('a supplier payment reaches the books', () => {
  it('reads the gross and the parts off the row, and posts them on their own accounts', async () => {
    const { entries, ledger } = await books();
    const repo = new LedgerPostingSupplierLedgerRepository(
      { findBySupplier: async () => [], countBySupplier: async () => 0, append: async () => {} },
      ledger,
      0,
      BRANCH,
    );

    await repo.append(
      SupplierLedgerEntry.create({
        supplierId: 'supplier-1',
        companyId: COMPANY,
        eventType: 'payment',
        amountPiasters: -10000,
        referenceType: 'Payment',
        referenceId: 'PAY-77',
        notes: null,
        occurredAt: '2026-09-09T09:00:00.000Z',
        branchId: BRANCH,
        withheldTaxPiasters: 200,
        discountPiasters: 100,
      }),
    );

    expect(entries.rows).toHaveLength(1);
    const lines = entries.rows[0].lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
    expect(lines).toEqual(['211 10000/0', '1111.1 0/9700', '216 0/200', '46 0/100']);
    expect(entries.rows[0].sourceType).toBe('supplier_payment');
    expect(entries.rows[0].sourceReference).toBe('PAY-77');
  });

  it('leaves an adjustment on the subledger without posting it', async () => {
    const { entries, ledger } = await books();
    const appended: SupplierLedgerEntry[] = [];
    const repo = new LedgerPostingSupplierLedgerRepository(
      {
        findBySupplier: async () => [],
        countBySupplier: async () => 0,
        append: async (e) => void appended.push(e),
      },
      ledger,
      0,
      BRANCH,
    );

    await repo.append(
      SupplierLedgerEntry.create({
        supplierId: 'supplier-1',
        companyId: COMPANY,
        eventType: 'adjustment',
        amountPiasters: -50,
        referenceType: null,
        referenceId: null,
        notes: 'تصحيح',
        occurredAt: '2026-09-09T10:00:00.000Z',
      }),
    );

    expect(appended).toHaveLength(1);
    expect(entries.rows).toHaveLength(0);
  });
});
