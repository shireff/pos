/**
 * The ageing route against the books, the way the owner reads it.
 *
 * Two records of the same debt are compared here: the customers' charges and the
 * receivable account. The test fixes the number the owner sees when they agree
 * and the number he sees when they do not, because a report that silently picked
 * one side would be worse than no report.
 */
import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const creditEntries = [
  { customerId: 'c1', amountPiasters: 10000, dueDate: '2026-11-01T00:00:00.000Z', occurredAt: '2026-10-02T09:00:00.000Z' },
  { customerId: 'c1', amountPiasters: -4000, dueDate: null, occurredAt: '2026-11-20T09:00:00.000Z' },
  { customerId: 'c2', amountPiasters: 7000, dueDate: '2026-12-20T00:00:00.000Z', occurredAt: '2026-12-05T09:00:00.000Z' },
];

const receivablePiasters = { value: 13000 };

vi.mock('@packages/infrastructure-mongodb', () => ({
  MongoCreditLedgerEntryRepository: vi.fn().mockImplementation(() => ({
    findForCompany: vi.fn().mockResolvedValue(creditEntries),
  })),
  MongoCustomerRepository: vi.fn().mockImplementation(() => ({
    findByCompany: vi.fn().mockResolvedValue([
      { id: 'c1', name: 'شركة النيل للتوزيع', creditLimitPiasters: 5000, creditTermsDays: 30 },
      { id: 'c2', name: 'بقالة الأمانة', creditLimitPiasters: 20000, creditTermsDays: 30 },
    ]),
  })),
  MongoAccountRepository: vi.fn().mockImplementation(() => ({
    findByCode: vi.fn().mockResolvedValue({ id: 'acc-112', code: '112' }),
  })),
  MongoJournalEntryRepository: vi.fn().mockImplementation(() => ({
    findUpTo: vi.fn().mockImplementation(async () => [
      {
        lines: [
          { accountId: 'acc-112', signedPiasters: receivablePiasters.value },
          { accountId: 'acc-41', signedPiasters: -receivablePiasters.value },
        ],
      },
    ]),
  })),
}));

import { GET } from './route';
import { authHeaders } from '../../../../../test-support/auth-token';

function request(asOf: string, permissions = ['reports.view.sales']): NextRequest {
  return new NextRequest(`http://localhost/api/v1/reports/customer-ageing?asOf=${asOf}`, {
    method: 'GET',
    headers: authHeaders(permissions),
  });
}

async function call(asOf: string, permissions?: string[]) {
  const response = await GET(request(asOf, permissions));
  return { status: response.status, body: await response.json() };
}

describe('GET /api/v1/reports/customer-ageing', () => {
  it('reconciles the customers against the receivable account', async () => {
    receivablePiasters.value = 13000;
    const { status, body } = await call('2026-12-12T00:00:00.000Z');
    expect(status).toBe(200);
    expect(body.data.totals.balancePiasters).toBe(13000);
    expect(body.data.receivableAccountPiasters).toBe(13000);
    expect(body.data.differencePiasters).toBe(0);
    expect(body.data.reconciles).toBe(true);
  });

  it('reports a difference when the books hold more than the customers do', async () => {
    receivablePiasters.value = 15000;
    const { body } = await call('2026-12-12T00:00:00.000Z');
    expect(body.data.differencePiasters).toBe(2000);
    expect(body.data.reconciles).toBe(false);
  });

  it('names each customer, ages the debt and flags who is over the limit', async () => {
    receivablePiasters.value = 13000;
    const { body } = await call('2026-12-12T00:00:00.000Z');
    const c1 = body.data.rows.find((r: { customerId: string }) => r.customerId === 'c1');
    expect(c1.customerName).toBe('شركة النيل للتوزيع');
    expect(c1.buckets.find((b: { key: string }) => b.key === '31-60').amountPiasters).toBe(6000);
    expect(c1.overLimitPiasters).toBe(1000);
  });

  it('refuses a caller without the reports permission', async () => {
    const { status } = await call('2026-12-12T00:00:00.000Z', ['customers.view']);
    expect(status).toBe(403);
  });
});
