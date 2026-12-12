/**
 * The mirror image of posting first.
 *
 * The decorators post before they write, so a document never exists without its
 * ledger line. That leaves the other direction: when the write is refused after the
 * posting, the ledger must not keep the money. The restaurant lane found the hole on a
 * sale whose order write failed validation after the posting had run, so every
 * decorator is driven here with an inner write that throws.
 */
import { describe, expect, it } from 'vitest';
import { SupplierInvoice, SupplierLedgerEntry } from '@packages/domain-purchasing';
import {
  PostPurchaseToLedger,
  PostSaleToLedger,
  SeedChartOfAccounts,
  UndoPosting,
} from '@packages/application-accounting';
import {
  InMemoryAccountRepository,
  InMemoryExpenseCategoryRepository,
  InMemoryJournalEntryRepository,
} from '../../../../packages/application/accounting/src/accounting.test-support';
import {
  LedgerPostingSupplierInvoiceRepository,
  LedgerPostingSupplierLedgerRepository,
} from './accounting-purchase-ledger';
import { LedgerPostingOrderRepository } from './accounting-sale-ledger';

const COMPANY = 'company-1';
const BRANCH = 'branch-1';

async function books(): Promise<{
  accounts: InMemoryAccountRepository;
  entries: InMemoryJournalEntryRepository;
  undo: UndoPosting;
}> {
  const accounts = new InMemoryAccountRepository();
  const entries = new InMemoryJournalEntryRepository();
  await new SeedChartOfAccounts(accounts, new InMemoryExpenseCategoryRepository()).execute({
    companyId: COMPANY,
    branchId: BRANCH,
    branchName: 'الفرع',
  });
  return { accounts, entries, undo: new UndoPosting(entries) };
}

/** What one account nets to, counting every entry and its contra. */
function netOf(entries: InMemoryJournalEntryRepository, code: string): number {
  return entries.rows.reduce((sum, entry) => {
    const line = entry.lines.find((l) => l.accountCode === code);
    return sum + (line ? line.signedPiasters : 0);
  }, 0);
}

function everyEntryReversed(entries: InMemoryJournalEntryRepository): boolean {
  const originals = entries.rows.filter((entry) => entry.reversesEntryId === null);
  return originals.length > 0 && originals.every((entry) => entry.reversedByEntryId !== null);
}

describe('a write refused after the posting', () => {
  it('undoes a sale posting when the order write is refused', async () => {
    const { accounts, entries, undo } = await books();
    const ledger = new PostSaleToLedger(accounts, entries);
    const refused = new Error('the validator refused the order');
    const repo = new LedgerPostingOrderRepository(
      {
        findById: async () => null,
        findByClientTxnId: async () => null,
        findByCompany: async () => [],
        findByShiftSession: async () => [],
        save: async () => {
          throw refused;
        },
      } as never,
      ledger,
      undo,
    );

    const order = {
      id: 'order-1',
      companyId: COMPANY,
      branchId: BRANCH,
      clientTxnId: 'txn-1',
      invoiceNumber: 'INV-1',
      createdAt: '2026-10-01T09:00:00.000Z',
      status: 'completed',
      subtotalPiasters: 5000,
      discountTotalPiasters: 0,
      taxTotalPiasters: 700,
      grandTotalPiasters: 5700,
      tenderedPiasters: 5700,
      changePiasters: 0,
      cashierId: 'user-1',
      lines: [{ costSnapshotPiasters: 4000, quantity: 1 }],
      payments: [{ tenderType: 'cash', amountPiasters: 5700 }],
    } as never;

    await expect(repo.save(order)).rejects.toThrow('the validator refused the order');

    // Two rows: the posting and the contra that says the order was refused.
    expect(entries.rows).toHaveLength(2);
    expect(entries.rows[1].sourceType).toBe('posting_reversal');
    expect(entries.rows[1].reversesEntryId).toBe(entries.rows[0].id);
    // And the book nets to nothing: no money moved for an order that does not exist.
    for (const code of ['1111.1', '41', '212', '112', '51', '113']) {
      expect(netOf(entries, code)).toBe(0);
    }
    expect(everyEntryReversed(entries)).toBe(true);
  });

  it('undoes a purchase posting when the invoice write is refused', async () => {
    const { accounts, entries, undo } = await books();
    const ledger = new PostPurchaseToLedger(accounts, entries);
    const repo = new LedgerPostingSupplierInvoiceRepository(
      {
        findById: async () => null,
        findByPurchaseOrder: async () => [],
        save: async () => {
          throw new Error('the invoice could not be written');
        },
      },
      { findById: async () => ({ id: 'po-1', branchId: BRANCH }), findByCompany: async () => [] } as never,
      ledger,
      undo,
    );

    const invoice = SupplierInvoice.create({
      companyId: COMPANY,
      purchaseOrderId: 'po-1',
      supplierId: 'supplier-1',
      invoiceNumber: 'INV-77',
      invoiceDate: '2026-10-01',
      totalAmountPiasters: 5700,
      taxAmountPiasters: 700,
      attachmentUrl: null,
    });

    await expect(repo.save(invoice)).rejects.toThrow('the invoice could not be written');
    expect(entries.rows).toHaveLength(2);
    for (const code of ['113', '115', '211']) {
      expect(netOf(entries, code)).toBe(0);
    }
  });

  it('undoes a purchase return when the credit note write is refused', async () => {
    const { accounts, entries, undo } = await books();
    const ledger = new PostPurchaseToLedger(accounts, entries);
    const appended: SupplierLedgerEntry[] = [];
    const repo = new LedgerPostingSupplierLedgerRepository(
      {
        findBySupplier: async () => [],
        countBySupplier: async () => 0,
        append: async (entry: SupplierLedgerEntry) => {
          appended.push(entry);
          throw new Error('the note could not be written');
        },
      },
      ledger,
      700,
      BRANCH,
      undo,
    );

    await expect(
      repo.append(
        SupplierLedgerEntry.create({
          supplierId: 'supplier-1',
          companyId: COMPANY,
          eventType: 'credit_note',
          amountPiasters: -5700,
          referenceType: 'CreditNote',
          referenceId: 'CN-1',
          notes: 'مرتجع',
          occurredAt: '2026-10-02T09:00:00.000Z',
        }),
      ),
    ).rejects.toThrow('the note could not be written');

    expect(entries.rows).toHaveLength(2);
    for (const code of ['211', '45', '115']) {
      expect(netOf(entries, code)).toBe(0);
    }
  });

  it('undoes a supplier payment when the subledger write is refused', async () => {
    const { accounts, entries, undo } = await books();
    const ledger = new PostPurchaseToLedger(accounts, entries);
    const repo = new LedgerPostingSupplierLedgerRepository(
      {
        findBySupplier: async () => [],
        countBySupplier: async () => 0,
        append: async () => {
          throw new Error('the payment row could not be written');
        },
      },
      ledger,
      0,
      BRANCH,
      undo,
    );

    await expect(
      repo.append(
        SupplierLedgerEntry.create({
          supplierId: 'supplier-1',
          companyId: COMPANY,
          eventType: 'payment',
          amountPiasters: -10000,
          referenceType: 'Payment',
          referenceId: 'PAY-1',
          notes: null,
          occurredAt: '2026-10-03T09:00:00.000Z',
          branchId: BRANCH,
          withheldTaxPiasters: 200,
          discountPiasters: 100,
        }),
      ),
    ).rejects.toThrow('the payment row could not be written');

    expect(entries.rows).toHaveLength(2);
    for (const code of ['211', '1111.1', '216', '46']) {
      expect(netOf(entries, code)).toBe(0);
    }
  });

  it('leaves the book untouched when the write succeeds', async () => {
    const { accounts, entries, undo } = await books();
    const ledger = new PostPurchaseToLedger(accounts, entries);
    const saved: SupplierInvoice[] = [];
    const repo = new LedgerPostingSupplierInvoiceRepository(
      {
        findById: async () => null,
        findByPurchaseOrder: async () => [],
        save: async (invoice: SupplierInvoice) => void saved.push(invoice),
      },
      { findById: async () => ({ id: 'po-1', branchId: BRANCH }), findByCompany: async () => [] } as never,
      ledger,
      undo,
    );

    await repo.save(
      SupplierInvoice.create({
        companyId: COMPANY,
        purchaseOrderId: 'po-1',
        supplierId: 'supplier-1',
        invoiceNumber: 'INV-78',
        invoiceDate: '2026-10-01',
        totalAmountPiasters: 5700,
        taxAmountPiasters: 700,
        attachmentUrl: null,
      }),
    );

    expect(saved).toHaveLength(1);
    expect(entries.rows).toHaveLength(1);
    expect(entries.rows[0].reversedByEntryId).toBeNull();
    expect(netOf(entries, '211')).toBe(-5700);
  });
});
