/**
 * A whole shop's life, event by event, read back off the ledger.
 *
 * Every event the product can produce is posted here through the same posting map
 * the application uses, then the trial balance is read: it must balance after each
 * kind of event, every account must show a balance its postings produce, and a
 * service shop must post nothing to stock.
 */
import { describe, expect, it } from 'vitest';
import {
  Account,
  PaymentFeePosting,
  PurchaseReturnPosting,
  SettlementDiscountPosting,
  StockCountVariancePosting,
  StockWriteOffPosting,
  SupplierPaymentPosting,
  ChartOfAccounts,
  ClosingEntry,
  CustomerAdvancePosting,
  DEFAULT_CHART,
  JournalEntry,
  JournalLine,
  OpeningBalances,
  PurchasePosting,
  SalePosting,
  SaleReturnPosting,
  ShiftCashTransfer,
  TrialBalanceService,
  VoucherPosting,
  branchCashCode,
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

let counter = 0;
function post(chart: ChartOfAccounts, lines: JournalLine[], sourceId: string, occurredAt: string, sourceType: JournalEntry['sourceType'] = 'manual'): JournalEntry {
  counter += 1;
  return JournalEntry.post({
    companyId: COMPANY,
    branchId: BRANCH,
    entryNumber: `JE-${String(counter).padStart(6, '0')}`,
    occurredAt,
    memo: `قيد ${sourceId}`,
    sourceType,
    sourceId,
    lines,
  });
}

function sale(overrides: Record<string, unknown> = {}) {
  return {
    companyId: COMPANY,
    branchId: BRANCH,
    orderId: 'order-1',
    clientTxnId: 'txn-1',
    invoiceNumber: 'INV-000001',
    occurredAt: '2026-03-01T10:00:00.000Z',
    subtotalPiasters: 15000,
    discountTotalPiasters: 0,
    taxTotalPiasters: 0,
    grandTotalPiasters: 15000,
    tenderedPiasters: 20000,
    changePiasters: 5000,
    costTotalPiasters: 9000,
    tenders: [{ tenderType: 'cash' as const, amountPiasters: 20000 }],
    cashierId: 'cashier-1',
    ...overrides,
  };
}

describe('a stock shop, event by event', () => {
  const chart = chartOf();
  const account = (role: Parameters<ChartOfAccounts['requireRole']>[0], branch?: string) =>
    chart.requireRole(role, branch ?? null);

  const entries: JournalEntry[] = [];
  const at = (day: number): string => `2026-03-${String(day).padStart(2, '0')}T10:00:00.000Z`;

  // 1. Opening balances: a safe, stock on the shelves, no drawer yet.
  entries.push(
    post(
      chart,
      OpeningBalances.lines(
        {
          lines: [
            { accountId: account('safe').id, debitPiasters: 10000 },
            { accountId: account('inventory').id, debitPiasters: 20000 },
          ],
        },
        chart,
      ),
      'opening-1',
      at(1),
    ),
  );

  // 2. The shift opens: the float moves from the safe into the drawer.
  entries.push(
    post(chart, ShiftCashTransfer.openLines({ branchId: BRANCH, amountPiasters: 2000, shiftId: 'S-1' }, chart), 'shift-1', at(1)),
  );

  // 3. Stock bought on credit: 100 net + 14 tax, nothing paid yet.
  entries.push(
    post(
      chart,
      PurchasePosting.lines(
        { branchId: BRANCH, purchaseId: 'PO-1', netPiasters: 10000, taxPiasters: 1400, totalPiasters: 11400, paidPiasters: 0, reference: 'PO-1' },
        chart,
      ),
      'purchase-1',
      at(2),
    ),
  );

  // 4. A cash sale of 150 paid with 200, cost 90.
  entries.push(post(chart, SalePosting.lines(sale(), chart), 'order-1', at(3), 'sale'));

  // 5. A card sale of 100, cost 60.
  entries.push(
    post(
      chart,
      SalePosting.lines(
        sale({
          orderId: 'order-2',
          clientTxnId: 'txn-2',
          invoiceNumber: 'INV-000002',
          subtotalPiasters: 10000,
          grandTotalPiasters: 10000,
          tenderedPiasters: 10000,
          changePiasters: 0,
          costTotalPiasters: 6000,
          tenders: [{ tenderType: 'card', amountPiasters: 10000 }],
        }),
        chart,
      ),
      'order-2',
      at(4),
      'sale',
    ),
  );

  // 6. A sale on account of 80, cost 48.
  entries.push(
    post(
      chart,
      SalePosting.lines(
        sale({
          orderId: 'order-3',
          clientTxnId: 'txn-3',
          invoiceNumber: 'INV-000003',
          subtotalPiasters: 8000,
          grandTotalPiasters: 8000,
          tenderedPiasters: 8000,
          changePiasters: 0,
          costTotalPiasters: 4800,
          tenders: [{ tenderType: 'customer_credit', amountPiasters: 8000 }],
        }),
        chart,
      ),
      'order-3',
      at(5),
      'sale',
    ),
  );

  // 7. The cash sale comes back in full: the goods, the money and the cost.
  entries.push(
    post(
      chart,
      SaleReturnPosting.lines(
        {
          branchId: BRANCH,
          returnId: 'return-1',
          originalOrderId: 'order-1',
          netPiasters: 15000,
          taxPiasters: 0,
          refundPiasters: 15000,
          costPiasters: 9000,
          refundMethod: 'cash',
          reference: 'INV-000001',
        },
        chart,
      ),
      'return-1',
      at(6),
      'manual',
    ),
  );

  // 8. A customer pays 30 in advance, before any invoice.
  entries.push(
    post(chart, CustomerAdvancePosting.lines({ branchId: BRANCH, amountPiasters: 3000, reference: 'ADV-1' }, chart), 'advance-1', at(7)),
  );

  // 9. A customer settles 20 of an old balance, by receipt voucher.
  entries.push(
    post(
      chart,
      VoucherPosting.lines(
        {
          kind: 'receipt',
          amountPiasters: 2000,
          cashAccountId: account('cash', BRANCH).id,
          contraAccountId: account('receivable').id,
          partyName: 'أحمد',
          description: 'سداد جزء من الحساب',
        },
        chart,
      ),
      'RV-000001',
      at(8),
      'receipt_voucher',
    ),
  );

  // 10. Supplies paid for by payment voucher.
  entries.push(
    post(
      chart,
      VoucherPosting.lines(
        {
          kind: 'payment',
          amountPiasters: 600,
          cashAccountId: account('cash', BRANCH).id,
          contraAccountId: chart.findByCode('521')?.id ?? '',
          partyName: 'مكتبة النور',
          description: 'أكياس',
        },
        chart,
      ),
      'PV-000001',
      at(9),
      'payment_voucher',
    ),
  );

  // 11. The supplier is paid 50 against the purchase.
  entries.push(
    post(
      chart,
      VoucherPosting.lines(
        {
          kind: 'payment',
          amountPiasters: 5000,
          cashAccountId: account('cash', BRANCH).id,
          contraAccountId: account('payable').id,
          partyName: 'مورد الألبان',
          description: 'دفعة على حساب المشتريات',
        },
        chart,
      ),
      'PV-000002',
      at(10),
      'payment_voucher',
    ),
  );

  // 12. The shift closes and the counted cash goes back to the safe: the drawer
  // holds 1400 by the books, and that is what is counted and banked.
  entries.push(
    post(chart, ShiftCashTransfer.closeLines({ branchId: BRANCH, amountPiasters: 1400, shiftId: 'S-1' }, chart), 'shift-1-close', at(10)),
  );

  it('balances after every event, and every account shows what its postings say', () => {
    for (const entry of entries) {
      expect(entry.totalDebits).toBe(entry.totalCredits);
    }

    const trial = TrialBalanceService.build({
      accounts: chart.accounts,
      entries,
      from: '2026-03-01T00:00:00.000Z',
      to: '2026-03-31T23:59:59.999Z',
    });
    expect(trial.balanced).toBe(true);
    expect(trial.totalDebitPiasters).toBe(trial.totalCreditPiasters);

    const closing = new Map(trial.rows.map((row) => [row.code, row.closingSignedPiasters]));
    // 2000 float + 15000 cash sale + 3000 advance + 2000 receipt - 600 supplies
    // - 5000 supplier - 15000 refund = 1400 counted, and all of it went to the safe.
    expect(closing.get('1111.1')).toBe(0);
    expect(closing.get('1114')).toBe(9400);
    // 20000 opening + 10000 bought - 9000 - 6000 - 4800 sold + 9000 returned.
    expect(closing.get('113')).toBe(19200);
    // 11400 owed less 5000 paid.
    expect(closing.get('211')).toBe(-6400);
    // 1400 input tax waiting to be claimed.
    expect(closing.get('115')).toBe(1400);
    // 33000 sold less 15000 returned.
    expect(closing.get('41')).toBe(-33000);
    expect(closing.get('43')).toBe(15000);
    // 19800 of cost, less the 9000 that came back.
    expect(closing.get('51')).toBe(10800);
    expect(closing.get('521')).toBe(600);
    expect(closing.get('215')).toBe(-3000);
    expect(closing.get('112')).toBe(6000);

    console.log(
      trial.rows
        .map((row) => `${row.code} ${row.name}: ${row.closingSignedPiasters}`)
        .join('\n'),
    );
  });
});

describe('the year closes and the books start again', () => {
  it('empties every revenue and expense account into retained earnings', () => {
    const chart = chartOf();
    const entries: JournalEntry[] = [
      post(
        chart,
        SalePosting.lines(sale({ costTotalPiasters: 9000 }), chart),
        'order-1',
        '2026-12-30T10:00:00.000Z',
        'sale',
      ),
      post(
        chart,
        VoucherPosting.lines(
          {
            kind: 'payment',
            amountPiasters: 600,
            cashAccountId: chart.requireRole('cash', BRANCH).id,
            contraAccountId: chart.findByCode('521')?.id ?? '',
            partyName: 'مكتبة النور',
            description: 'أكياس',
          },
          chart,
        ),
        'PV-000001',
        '2026-12-30T11:00:00.000Z',
        'payment_voucher',
      ),
    ];

    const closing = ClosingEntry.lines(
      { accounts: chart.accounts, entries, to: '2026-12-31T23:59:59.999Z' },
      chart,
    );
    const closingEntry = post(chart, closing, 'closing-2026', '2026-12-31T23:59:00.000Z');
    entries.push(closingEntry);

    const trial = TrialBalanceService.build({
      accounts: chart.accounts,
      entries,
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.999Z',
    });
    expect(trial.balanced).toBe(true);

    const closingBalances = new Map(trial.rows.map((row) => [row.code, row.closingSignedPiasters]));
    // Nothing is left in a revenue or expense account.
    expect(closingBalances.get('41')).toBe(0);
    expect(closingBalances.get('51')).toBe(0);
    expect(closingBalances.get('521')).toBe(0);
    // Profit of the year: 15000 revenue - 9000 cost - 600 supplies = 5400 in equity.
    expect(closingBalances.get('32')).toBe(-5400);
  });
});

describe('a service shop', () => {
  it('posts nothing to stock, because there is no stock', () => {
    const chart = chartOf();
    const entry = post(
      chart,
      SalePosting.lines(
        sale({
          orderId: 'svc-1',
          clientTxnId: 'svc-1',
          invoiceNumber: 'SVC-1',
          subtotalPiasters: 50000,
          grandTotalPiasters: 50000,
          tenderedPiasters: 50000,
          changePiasters: 0,
          costTotalPiasters: 0,
          tenders: [{ tenderType: 'cash' as const, amountPiasters: 50000 }],
        }),
        chart,
      ),
      'svc-1',
      '2026-04-01T10:00:00.000Z',
      'sale',
    );
    const codes = entry.lines.map((line) => line.accountCode);
    expect(codes).toEqual(['1111.1', '41']);
    expect(entry.totalDebits).toBe(50000);
    expect(entry.totalCredits).toBe(50000);
  });
});

describe('a stock event and a settlement always reach the books', () => {
  const chart = chartOf();
  const code = (entry: JournalEntry): Array<[string, number, number]> =>
    entry.lines.map((line) => [line.accountCode, line.debitPiasters, line.creditPiasters]);

  it('writes off expiry and damage to their own accounts, and a count difference to its own', () => {
    const expiry = post(
      chart,
      StockWriteOffPosting.lines(
        { kind: 'expiry', costPiasters: 1200, reference: 'EXP-1', reason: 'انتهاء الصلاحية' },
        chart,
      ),
      'writeoff-1',
      '2026-05-01T10:00:00.000Z',
    );
    expect(code(expiry)).toEqual([
      ['531', 1200, 0],
      ['113', 0, 1200],
    ]);

    const damage = post(
      chart,
      StockWriteOffPosting.lines(
        { kind: 'damage', costPiasters: 800, reference: 'DMG-1', reason: 'كسر في النقل' },
        chart,
      ),
      'writeoff-2',
      '2026-05-01T11:00:00.000Z',
    );
    expect(code(damage)).toEqual([
      ['532', 800, 0],
      ['113', 0, 800],
    ]);

    const shortage = post(
      chart,
      StockCountVariancePosting.lines({ differencePiasters: 300, reference: 'COUNT-1' }, chart),
      'count-1',
      '2026-05-02T10:00:00.000Z',
    );
    expect(code(shortage)).toEqual([
      ['54', 300, 0],
      ['113', 0, 300],
    ]);

    const surplus = post(
      chart,
      StockCountVariancePosting.lines({ differencePiasters: -200, reference: 'COUNT-2' }, chart),
      'count-2',
      '2026-05-02T11:00:00.000Z',
    );
    expect(code(surplus)).toEqual([
      ['113', 200, 0],
      ['54', 0, 200],
    ]);
  });

  it('refuses a write-off with no reason, because the reason picks the account', () => {
    expect(() =>
      StockWriteOffPosting.lines({ kind: 'expiry', costPiasters: 100, reference: 'X', reason: '  ' }, chart),
    ).toThrow(/why the stock left/);
  });

  it('sends a purchase return to the contra account and the input tax back off', () => {
    const entry = post(
      chart,
      PurchaseReturnPosting.lines(
        { netPiasters: 5000, taxPiasters: 700, totalPiasters: 5700, reference: 'PR-1' },
        chart,
      ),
      'purchase-return-1',
      '2026-05-03T10:00:00.000Z',
    );
    expect(code(entry)).toEqual([
      ['45', 0, 5000],
      ['115', 0, 700],
      ['211', 5700, 0],
    ]);
  });

  it('posts the fee the settlement says, and nothing when it says nothing', () => {
    const bank = chart.requireRole('bank');
    const entry = post(
      chart,
      PaymentFeePosting.lines({ feePiasters: 250, settlementAccountId: bank.id, reference: 'SET-1' }, chart),
      'fee-1',
      '2026-05-04T10:00:00.000Z',
    );
    expect(code(entry)).toEqual([
      ['55', 250, 0],
      ['1112', 0, 250],
    ]);
    expect(PaymentFeePosting.lines({ feePiasters: 0, settlementAccountId: bank.id, reference: 'SET-2' }, chart)).toEqual([]);
  });

  it('keeps a settlement discount on its own account instead of netting it', () => {
    const allowed = post(
      chart,
      SettlementDiscountPosting.allowed({ discountPiasters: 200, reference: 'INV-9' }, chart),
      'discount-1',
      '2026-05-05T10:00:00.000Z',
    );
    expect(code(allowed)).toEqual([
      ['56', 200, 0],
      ['112', 0, 200],
    ]);

    const received = post(
      chart,
      SettlementDiscountPosting.received({ discountPiasters: 150, reference: 'PO-9' }, chart),
      'discount-2',
      '2026-05-05T11:00:00.000Z',
    );
    expect(code(received)).toEqual([
      ['211', 150, 0],
      ['46', 0, 150],
    ]);
  });

  it('pays a supplier with withholding and a discount, and refuses a payment that does not settle the invoice', () => {
    const entry = post(
      chart,
      SupplierPaymentPosting.lines(
        {
          branchId: BRANCH,
          invoicePiasters: 10000,
          paidPiasters: 9700,
          withheldPiasters: 200,
          discountPiasters: 100,
          reference: 'PO-10',
        },
        chart,
      ),
      'supplier-payment-1',
      '2026-05-06T10:00:00.000Z',
    );
    expect(code(entry)).toEqual([
      ['211', 10000, 0],
      ['1111.1', 0, 9700],
      ['216', 0, 200],
      ['46', 0, 100],
    ]);

    expect(() =>
      SupplierPaymentPosting.lines(
        { branchId: BRANCH, invoicePiasters: 10000, paidPiasters: 9000, withheldPiasters: 0, discountPiasters: 0, reference: 'PO-11' },
        chart,
      ),
    ).toThrow(/settles 9000/);
  });
});
