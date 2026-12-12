import { describe, it, expect } from 'vitest';
import { CreditAgeingService, CustomerStatementPeriodService, CreditStatementService } from './domain-services';

type Entry = {
  customerId: string;
  amountPiasters: number;
  dueDate: string | null;
  occurredAt: string;
  eventType?: string;
  referenceType?: string | null;
  referenceId?: string | null;
};

function entry(overrides: Partial<Entry> = {}): Entry {
  return {
    customerId: 'cust-1',
    amountPiasters: 10000,
    dueDate: '2026-11-01T00:00:00.000Z',
    occurredAt: '2026-10-02T09:00:00.000Z',
    eventType: 'purchase_on_credit',
    referenceType: 'order',
    referenceId: 'order-1',
    ...overrides,
  };
}

describe('credit ageing — a wholesaler needs to know how late the money is', () => {
  it('puts a charge in the bucket its due date earns, not the bucket its sale date earns', () => {
    const result = CreditAgeingService.age({
      entries: [entry({ dueDate: '2026-11-01T00:00:00.000Z' })],
      asOf: '2026-12-12T00:00:00.000Z',
    });
    const row = result.rows[0];
    expect(row.customerId).toBe('cust-1');
    expect(row.balancePiasters).toBe(10000);
    expect(row.buckets.find((b) => b.key === '31-60')?.amountPiasters).toBe(10000);
    expect(row.oldestDaysOverdue).toBe(41);
  });

  it('keeps a charge that is not yet due out of the overdue buckets', () => {
    const result = CreditAgeingService.age({
      entries: [entry({ dueDate: '2027-01-15T00:00:00.000Z' })],
      asOf: '2026-12-12T00:00:00.000Z',
    });
    expect(result.rows[0].buckets.find((b) => b.key === 'current')?.amountPiasters).toBe(10000);
    expect(result.rows[0].oldestDaysOverdue).toBe(0);
  });

  it('settles the oldest charge first, so a payment ages the debt the way the shop does', () => {
    const result = CreditAgeingService.age({
      entries: [
        entry({ amountPiasters: 10000, dueDate: '2026-10-01T00:00:00.000Z', occurredAt: '2026-09-01T00:00:00.000Z' }),
        entry({ amountPiasters: 5000, dueDate: '2026-12-01T00:00:00.000Z', occurredAt: '2026-11-01T00:00:00.000Z' }),
        entry({
          amountPiasters: -8000,
          dueDate: null,
          occurredAt: '2026-11-10T00:00:00.000Z',
          eventType: 'payment',
        }),
      ],
      asOf: '2026-12-12T00:00:00.000Z',
    });
    const buckets = Object.fromEntries(result.rows[0].buckets.map((b) => [b.key, b.amountPiasters]));
    expect(buckets['90+']).toBe(0);
    // 10,000 due 1 October, 8,000 paid on 10 November: 2,000 left, 72 days late.
    expect(buckets['61-90']).toBe(2000);
    expect(buckets['1-30']).toBe(5000);
    expect(result.rows[0].balancePiasters).toBe(7000);
  });

  it('adds up to the same balance the ledger folds, customer by customer', () => {
    const entries: Entry[] = [
      entry({ customerId: 'a', amountPiasters: 10000 }),
      entry({ customerId: 'a', amountPiasters: -3000, dueDate: null, eventType: 'payment' }),
      entry({ customerId: 'b', amountPiasters: 4000, dueDate: '2026-12-20T00:00:00.000Z' }),
    ];
    const result = CreditAgeingService.age({ entries, asOf: '2026-12-12T00:00:00.000Z' });
    const folded = new Map<string, number>();
    for (const e of entries) folded.set(e.customerId, (folded.get(e.customerId) ?? 0) + e.amountPiasters);
    for (const row of result.rows) expect(row.balancePiasters).toBe(folded.get(row.customerId));
    expect(result.totals.balancePiasters).toBe(11000);
    const bucketSum = result.totals.buckets.reduce((sum, b) => sum + b.amountPiasters, 0);
    expect(bucketSum).toBe(result.totals.balancePiasters);
  });

  it('shows money paid in advance rather than losing it', () => {
    const result = CreditAgeingService.age({
      entries: [entry({ amountPiasters: -2500, dueDate: null, eventType: 'payment' })],
      asOf: '2026-12-12T00:00:00.000Z',
    });
    expect(result.rows[0].balancePiasters).toBe(-2500);
    expect(result.rows[0].buckets.find((b) => b.key === 'current')?.amountPiasters).toBe(-2500);
  });

  it('leaves a customer who owes nothing off the list', () => {
    const result = CreditAgeingService.age({
      entries: [entry({ amountPiasters: 5000 }), entry({ amountPiasters: -5000, dueDate: null, eventType: 'payment' })],
      asOf: '2026-12-12T00:00:00.000Z',
    });
    expect(result.rows).toHaveLength(0);
    expect(result.totals.balancePiasters).toBe(0);
  });
});

describe('customer statement over a period', () => {
  const entries = [
    entry({ amountPiasters: 10000, occurredAt: '2026-11-05T09:00:00.000Z', dueDate: '2026-12-05T00:00:00.000Z' }),
    entry({ amountPiasters: -4000, occurredAt: '2026-11-20T09:00:00.000Z', dueDate: null, eventType: 'payment' }),
    entry({ amountPiasters: 6000, occurredAt: '2026-12-03T09:00:00.000Z', dueDate: '2027-01-02T00:00:00.000Z' }),
  ];

  it('opens with what was owed before the period and closes at the ledger balance', () => {
    const period = CustomerStatementPeriodService.build({
      entries,
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.999Z',
    });
    expect(period.openingPiasters).toBe(6000);
    expect(period.rows).toHaveLength(1);
    expect(period.rows[0].debitPiasters).toBe(6000);
    expect(period.rows[0].balancePiasters).toBe(12000);
    expect(period.closingPiasters).toBe(12000);
    expect(period.closingPiasters).toBe(CreditStatementService.fold(entries).balancePiasters);
  });

  it('carries a running balance down the page', () => {
    const period = CustomerStatementPeriodService.build({
      entries,
      from: '2026-11-01T00:00:00.000Z',
      to: '2026-11-30T23:59:59.999Z',
    });
    expect(period.rows.map((r) => r.balancePiasters)).toEqual([10000, 6000]);
    expect(period.chargedPiasters).toBe(10000);
    expect(period.paidPiasters).toBe(4000);
    expect(period.closingPiasters).toBe(6000);
  });
});

describe('customer credit terms', () => {
  it('defaults to cash terms and refuses a negative term', async () => {
    const { Customer } = await import('./aggregates');
    const customer = Customer.create({ companyId: 'co', name: 'شركة النيل', phone: '0100' });
    expect(customer.creditTermsDays).toBe(0);
    expect(() => customer.updateProfile({ creditTermsDays: -1 })).toThrow();
    customer.updateProfile({ creditTermsDays: 30 });
    expect(customer.creditTermsDays).toBe(30);
  });
});
