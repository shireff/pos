/**
 * Goods that leave the shop before their invoice.
 *
 * The delivery note moves the cost and nothing else, because there is no revenue and
 * no tax until the invoice. The invoice then posts the sale in full and empties 118,
 * so the balance in بضاعة مسلمة ولم تُفوتر is always exactly the goods delivered and
 * not yet invoiced.
 */
import { describe, expect, it } from 'vitest';
import {
  Account,
  ChartOfAccounts,
  DEFAULT_CHART,
  DeliveredGoodsInvoicePosting,
  DeliveryNotePosting,
  JournalEntry,
  JournalLine,
  TrialBalanceService,
} from './index';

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
      code: '1111.1',
      name: 'خزينة الفرع',
      nameEn: 'Branch drawer',
      type: 'asset',
      parentId: cashParent.id,
      role: 'cash',
      branchId: BRANCH,
      isSystem: true,
    }),
  );
  return ChartOfAccounts.of(accounts);
}

let counter = 0;
function post(
  chart: ChartOfAccounts,
  lines: JournalLine[],
  sourceId: string,
  sourceType: JournalEntry['sourceType'],
): JournalEntry {
  counter += 1;
  return JournalEntry.post({
    companyId: COMPANY,
    branchId: BRANCH,
    entryNumber: `JE-${String(counter).padStart(6, '0')}`,
    occurredAt: '2026-10-01T09:00:00.000Z',
    memo: `قيد ${sourceId}`,
    sourceType,
    sourceId,
    lines,
  });
}

function balancesOf(chart: ChartOfAccounts, entries: JournalEntry[]): Map<string, number> {
  const balance = TrialBalanceService.build({
    accounts: chart.accounts,
    entries,
    from: '2026-10-01T00:00:00.000Z',
    to: '2026-10-31T23:59:59.999Z',
  });
  return new Map(balance.rows.map((row) => [row.code, row.closingSignedPiasters]));
}

function lines(entry: JournalEntry): string[] {
  return entry.lines.map((l) => `${l.accountCode} ${l.debitPiasters}/${l.creditPiasters}`);
}

describe('goods delivered before the invoice', () => {
  it('moves the cost out of stock and leaves revenue and tax alone', () => {
    const chart = chartOf();
    const entry = post(
      chart,
      DeliveryNotePosting.lines({ costPiasters: 4000, reference: 'DN-1' }, chart),
      'DN-1',
      'sale',
    );
    expect(lines(entry)).toEqual(['118 4000/0', '113 0/4000']);
  });

  it('posts the sale in full when the invoice follows, and empties 118', () => {
    const chart = chartOf();
    const note = post(
      chart,
      DeliveryNotePosting.lines({ costPiasters: 4000, reference: 'DN-2' }, chart),
      'DN-2',
      'sale',
    );
    const invoice = post(
      chart,
      DeliveredGoodsInvoicePosting.lines(
        { netPiasters: 6000, taxPiasters: 840, costPiasters: 4000, reference: 'INV-2' },
        chart,
      ),
      'INV-2',
      'sale',
    );

    expect(lines(invoice)).toEqual([
      '112 6840/0',
      '41 0/6000',
      '212 0/840',
      '51 4000/0',
      '118 0/4000',
    ]);

    const byCode = balancesOf(chart, [note, invoice]);
    expect(byCode.get('118')).toBe(0);
    expect(byCode.get('113')).toBe(-4000);
    expect(byCode.get('112')).toBe(6840);
    expect(byCode.get('41')).toBe(-6000);
    expect(byCode.get('212')).toBe(-840);
    expect(byCode.get('51')).toBe(4000);
  });

  it('leaves the delivered cost in 118 when the invoice never comes', () => {
    const chart = chartOf();
    const note = post(
      chart,
      DeliveryNotePosting.lines({ costPiasters: 2500, reference: 'DN-3' }, chart),
      'DN-3',
      'sale',
    );
    const byCode = balancesOf(chart, [note]);
    // The asset stays on the books: this is the number somebody has to chase.
    expect(byCode.get('118')).toBe(2500);
    expect(byCode.get('41')).toBeUndefined();
  });

  it('posts nothing for a delivery with no cost, such as a service', () => {
    const chart = chartOf();
    expect(DeliveryNotePosting.lines({ costPiasters: 0, reference: 'DN-4' }, chart)).toEqual([]);
  });
});
