import { describe, it, expect, vi } from 'vitest';
import {
  Account,
  ChartOfAccounts,
  DEFAULT_CHART,
  branchCashCode,
  type JournalLine,
} from '@packages/domain-accounting';
import { DeliveryNote } from '@packages/domain-sales';
import {
  IssueDeliveryNote,
  InvoiceDeliveryNote,
  type DeliveryNoteCommit,
  type DeliveryNoteRepository,
} from './delivery-note';

const COMPANY = 'company-1';
const BRANCH = 'branch-1';

function chartOf(): ChartOfAccounts {
  const byCode = new Map<string, Account>();
  const accounts = DEFAULT_CHART.map((definition) => {
    const account = Account.create({
      companyId: COMPANY,
      code: definition.code,
      name: definition.name,
      nameEn: definition.nameEn,
      type: definition.type,
      parentId: definition.parentCode ? (byCode.get(definition.parentCode)?.id ?? null) : null,
      role: definition.role,
      isSystem: definition.role !== null,
    });
    byCode.set(definition.code, account);
    return account;
  });
  const cashParent = byCode.get('1111');
  if (!cashParent) throw new Error('no cash parent');
  accounts.push(
    Account.create({
      companyId: COMPANY,
      code: branchCashCode(1),
      name: 'خزينة الفرع',
      type: 'asset',
      parentId: cashParent.id,
      role: 'cash',
      branchId: BRANCH,
      isSystem: true,
    }),
  );
  return ChartOfAccounts.of(accounts);
}

function note(): DeliveryNote {
  return DeliveryNote.create({
    companyId: COMPANY,
    branchId: BRANCH,
    warehouseId: 'wh-1',
    customerId: 'cust-1',
    noteNumber: 'DN-2026-0001',
    lines: [
      { productId: 'p1', productVariantId: 'v1', quantity: 24, unitPricePiasters: 1500 },
      { productId: 'p2', productVariantId: 'v2', quantity: 6, unitPricePiasters: 4000 },
    ],
  });
}

function harness(noteToServe: DeliveryNote) {
  const commits: Parameters<DeliveryNoteCommit['commit']>[0][] = [];
  const repo: DeliveryNoteRepository = {
    findById: vi.fn().mockResolvedValue(noteToServe),
    save: vi.fn().mockResolvedValue(undefined),
  };
  const chart = { chartFor: vi.fn().mockResolvedValue(chartOf()) };
  const commit: DeliveryNoteCommit = {
    commit: vi.fn(async (input) => {
      commits.push(input);
    }),
  };
  return { repo, chart, commit, commits };
}

const costs = { v1: 900, v2: 2500 };
const COST = 24 * 900 + 6 * 2500;

function byCode(lines: readonly JournalLine[]): Record<string, { dr: number; cr: number }> {
  const out: Record<string, { dr: number; cr: number }> = {};
  for (const line of lines) {
    out[line.accountCode] = { dr: line.debitPiasters, cr: line.creditPiasters };
  }
  return out;
}

describe('issuing a delivery note — the goods leave, the cost moves, nothing else', () => {
  it('posts the cost out of stock into goods delivered and not invoiced', async () => {
    const n = note();
    const { repo, chart, commit, commits } = harness(n);
    const issued = await new IssueDeliveryNote(repo, chart, commit).execute({
      companyId: COMPANY,
      deliveryNoteId: n.id,
      costByVariant: costs,
      issuedAt: '2026-12-12T09:00:00.000Z',
    });

    expect(issued.status).toBe('issued');
    expect(issued.costPiasters).toBe(COST);
    expect(commits).toHaveLength(1);
    const journal = commits[0].journal;
    expect(journal.sourceType).toBe('delivery_note');
    expect(byCode(journal.lines)).toEqual({
      '118': { dr: COST, cr: 0 },
      '113': { dr: 0, cr: COST },
    });
    // No revenue, no tax, no receivable: the shop has not invoiced.
    const codes = journal.lines.map((l) => l.accountCode);
    expect(codes).not.toContain('41');
    expect(codes).not.toContain('212');
    expect(codes).not.toContain('112');
    expect(commits[0].movements).toHaveLength(2);
    expect(commits[0].movements[0]).toMatchObject({ productVariantId: 'v1', quantity: 24, unitCostPiasters: 900 });
  });

  it('refuses to move goods whose cost nobody knows', async () => {
    const n = note();
    const { repo, chart, commit, commits } = harness(n);
    await expect(
      new IssueDeliveryNote(repo, chart, commit).execute({
        companyId: COMPANY,
        deliveryNoteId: n.id,
        costByVariant: { v1: 900 },
      }),
    ).rejects.toMatchObject({ code: 'DELIVERY_NOTE_COST_MISSING' });
    expect(commits).toHaveLength(0);
    expect(n.status).toBe('draft');
  });

  it('leaves the note a draft when the commit fails, so nothing half happened', async () => {
    const n = note();
    const { repo, chart, commit } = harness(n);
    (commit.commit as unknown as { mockRejectedValue: (e: Error) => void }).mockRejectedValue(
      new Error('the ledger refused the entry'),
    );
    await expect(
      new IssueDeliveryNote(repo, chart, commit).execute({
        companyId: COMPANY,
        deliveryNoteId: n.id,
        costByVariant: costs,
      }),
    ).rejects.toThrow('the ledger refused the entry');
    expect(repo.save).not.toHaveBeenCalled();
  });
});

describe('the invoice that follows the delivery', () => {
  async function issued() {
    const n = note();
    const h = harness(n);
    await new IssueDeliveryNote(h.repo, h.chart, h.commit).execute({
      companyId: COMPANY,
      deliveryNoteId: n.id,
      costByVariant: costs,
      issuedAt: '2026-12-12T09:00:00.000Z',
    });
    h.commits.length = 0;
    return { n, ...h };
  }

  it('bills the customer and clears 118, not stock a second time', async () => {
    const { n, repo, chart, commit, commits } = await issued();
    const invoiced = await new InvoiceDeliveryNote(repo, chart, commit).execute({
      companyId: COMPANY,
      deliveryNoteId: n.id,
      orderId: 'order-1',
      netPiasters: 48000,
      taxPiasters: 6720,
    });

    expect(invoiced.status).toBe('invoiced');
    expect(invoiced.invoiceOrderId).toBe('order-1');
    const lines = byCode(commits[0].journal.lines);
    expect(lines['112']).toEqual({ dr: 54720, cr: 0 });
    expect(lines['41']).toEqual({ dr: 0, cr: 48000 });
    expect(lines['212']).toEqual({ dr: 0, cr: 6720 });
    expect(lines['51']).toEqual({ dr: COST, cr: 0 });
    expect(lines['118']).toEqual({ dr: 0, cr: COST });
    expect(lines['113']).toBeUndefined();
    expect(commits[0].journal.sourceType).toBe('delivered_goods_invoice');
  });

  it('refuses a second invoice for the same goods', async () => {
    const { n, repo, chart, commit } = await issued();
    const invoice = new InvoiceDeliveryNote(repo, chart, commit);
    await invoice.execute({
      companyId: COMPANY,
      deliveryNoteId: n.id,
      orderId: 'order-1',
      netPiasters: 48000,
      taxPiasters: 6720,
    });
    await expect(
      invoice.execute({
        companyId: COMPANY,
        deliveryNoteId: n.id,
        orderId: 'order-2',
        netPiasters: 48000,
        taxPiasters: 6720,
      }),
    ).rejects.toMatchObject({ code: 'DELIVERY_NOTE_ALREADY_INVOICED' });
  });

  it('refuses to invoice goods that have not left', async () => {
    const n = note();
    const { repo, chart, commit, commits } = harness(n);
    await expect(
      new InvoiceDeliveryNote(repo, chart, commit).execute({
        companyId: COMPANY,
        deliveryNoteId: n.id,
        orderId: 'order-1',
        netPiasters: 48000,
        taxPiasters: 6720,
      }),
    ).rejects.toMatchObject({ code: 'DELIVERY_NOTE_NOT_ISSUED' });
    expect(commits).toHaveLength(0);
  });
});
