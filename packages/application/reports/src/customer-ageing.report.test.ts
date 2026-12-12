import { describe, it, expect } from 'vitest';
import {
  CustomerAgeingReport,
  type AgeingEntrySource,
  type AgeingCustomerDirectory,
  type ReceivableBalanceSource,
} from './reports/customer-ageing.report';

const entries = [
  { customerId: 'c1', amountPiasters: 10000, dueDate: '2026-11-01T00:00:00.000Z', occurredAt: '2026-10-02T09:00:00.000Z' },
  { customerId: 'c1', amountPiasters: -4000, dueDate: null, occurredAt: '2026-11-20T09:00:00.000Z' },
  { customerId: 'c2', amountPiasters: 7000, dueDate: '2026-12-20T00:00:00.000Z', occurredAt: '2026-12-05T09:00:00.000Z' },
];

function build(receivablePiasters: number) {
  const entrySource: AgeingEntrySource = { findForCompany: async () => entries };
  const directory: AgeingCustomerDirectory = {
    findForCompany: async (_companyId, ids) =>
      [
        { customerId: 'c1', name: 'شركة النيل للتوزيع', creditLimitPiasters: 5000, creditTermsDays: 30 },
        { customerId: 'c2', name: 'بقالة الأمانة', creditLimitPiasters: 20000, creditTermsDays: 30 },
      ].filter((c) => ids.includes(c.customerId)),
  };
  const receivable: ReceivableBalanceSource = { receivableBalancePiasters: async () => receivablePiasters };
  return new CustomerAgeingReport(entrySource, directory, receivable);
}

describe('customer ageing report — the credit ledger against the receivable account', () => {
  it('ages each customer, names them, and flags who is over the limit', async () => {
    const report = await build(13000).execute({ companyId: 'co', asOf: '2026-12-12T00:00:00.000Z' });
    const c1 = report.rows.find((r) => r.customerId === 'c1')!;
    expect(c1.customerName).toBe('شركة النيل للتوزيع');
    expect(c1.balancePiasters).toBe(6000);
    expect(c1.overLimitPiasters).toBe(1000);
    expect(report.rows.find((r) => r.customerId === 'c2')!.overLimitPiasters).toBe(0);
    expect(report.totals.balancePiasters).toBe(13000);
  });

  it('reconciles when the books and the customers agree', async () => {
    const report = await build(13000).execute({ companyId: 'co', asOf: '2026-12-12T00:00:00.000Z' });
    expect(report.receivableAccountPiasters).toBe(13000);
    expect(report.differencePiasters).toBe(0);
    expect(report.reconciles).toBe(true);
  });

  it('states a difference rather than hiding it', async () => {
    const report = await build(15000).execute({ companyId: 'co', asOf: '2026-12-12T00:00:00.000Z' });
    expect(report.differencePiasters).toBe(2000);
    expect(report.reconciles).toBe(false);
  });
});
