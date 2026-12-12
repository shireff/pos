/**
 * The statement route, called the way a client calls it.
 *
 * The point of the test is the number a wholesaler hands his customer: the page
 * opens at what was owed before the period and closes at the ledger's own
 * balance. A route that returned only the entries would leave the closing figure
 * to whoever rendered the screen, and two screens would then disagree.
 */
import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const entries = [
  {
    customerId: 'cust-1',
    companyId: 'company-1',
    amountPiasters: 10000,
    occurredAt: '2026-11-05T09:00:00.000Z',
    dueDate: '2026-12-05T00:00:00.000Z',
    eventType: 'purchase_on_credit',
    referenceType: 'order',
    referenceId: 'order-1',
  },
  {
    customerId: 'cust-1',
    companyId: 'company-1',
    amountPiasters: -4000,
    occurredAt: '2026-11-20T09:00:00.000Z',
    dueDate: null,
    eventType: 'payment',
    referenceType: 'payment',
    referenceId: 'pay-1',
  },
  {
    customerId: 'cust-1',
    companyId: 'company-1',
    amountPiasters: 6000,
    occurredAt: '2026-12-03T09:00:00.000Z',
    dueDate: '2027-01-02T00:00:00.000Z',
    eventType: 'purchase_on_credit',
    referenceType: 'order',
    referenceId: 'order-2',
  },
];

vi.mock('@packages/infrastructure-mongodb', () => ({
  MongoCustomerRepository: vi.fn().mockImplementation(() => ({
    findById: vi.fn().mockResolvedValue({
      id: 'cust-1',
      name: 'شركة النيل للتوزيع',
      phone: '01000000000',
      taxIdentity: null,
      creditLimitPiasters: 20000,
      creditTermsDays: 30,
    }),
  })),
  MongoCreditLedgerEntryRepository: vi.fn().mockImplementation(() => ({
    findByCustomer: vi.fn().mockResolvedValue(entries),
  })),
}));

import { GET } from './route';
import { authHeaders } from '../../../../../../test-support/auth-token';

function request(query: string, permissions = ['customers.view']): NextRequest {
  return new NextRequest(`http://localhost/api/v1/customers/cust-1/statement${query}`, {
    method: 'GET',
    headers: authHeaders(permissions),
  });
}

async function call(query: string, permissions?: string[]) {
  const response = await GET(request(query, permissions), {
    params: Promise.resolve({ id: 'cust-1' }),
  });
  return { status: response.status, body: await response.json() };
}

describe('GET /api/v1/customers/[id]/statement', () => {
  it('opens at the balance before the period and closes at the ledger balance', async () => {
    const { status, body } = await call('?from=2026-12-01T00:00:00.000Z&to=2026-12-31T23:59:59.999Z');
    expect(status).toBe(200);
    expect(body.data.period.openingPiasters).toBe(6000);
    expect(body.data.period.closingPiasters).toBe(12000);
    expect(body.data.period.rows).toHaveLength(1);
    expect(body.data.period.rows[0].balancePiasters).toBe(12000);
  });

  it('names the customer and carries the terms and the limit onto the page', async () => {
    const { body } = await call('?from=2026-12-01T00:00:00.000Z&to=2026-12-31T23:59:59.999Z');
    expect(body.data.customer.name).toBe('شركة النيل للتوزيع');
    expect(body.data.customer.creditTermsDays).toBe(30);
    expect(body.data.labels.title.ar).toBe('كشف حساب عميل');
    expect(body.data.labels.title.en).toBe('Customer statement of account');
  });

  it('refuses a period that starts after it ends', async () => {
    const { status } = await call('?from=2026-12-31T00:00:00.000Z&to=2026-12-01T00:00:00.000Z');
    expect(status).toBeGreaterThanOrEqual(400);
  });

  it('refuses a caller without the customers permission', async () => {
    const { status } = await call('', ['sales.create']);
    expect(status).toBe(403);
  });
});
