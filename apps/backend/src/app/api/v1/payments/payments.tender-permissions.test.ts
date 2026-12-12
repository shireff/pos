/**
 * The payment route's tender guard, and the refund route's approval check.
 *
 * Both routes used to accept the coarse payments.tender.record: a cashier who
 * could take a payment could also record a customer-credit payment and reverse
 * one. These post past the register screen, the way a client that ignores the
 * UI would.
 */
import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('../../../../lib/license-deps', () => ({
  getLicenseDeps: () => ({
    saleLicenseGuard: { assertCanSell: vi.fn().mockResolvedValue(undefined) },
  }),
}));

vi.mock('@packages/infrastructure-mongodb', () => {
  const repo = () => ({
    findById: vi.fn().mockResolvedValue(null),
    save: vi.fn().mockResolvedValue(undefined),
    findByCompany: vi.fn().mockResolvedValue([]),
    append: vi.fn().mockResolvedValue(undefined),
  });
  return {
    MongoSaleReconciliationLog: vi.fn().mockImplementation(repo),
    MongoSaleLineOverrideRepository: vi.fn().mockImplementation(repo),
    MongoCustomerCreditPort: vi.fn().mockImplementation(repo),
    MongoPaymentTransactionRepository: vi.fn().mockImplementation(repo),
    MongoPaymentMethodRepository: vi.fn().mockImplementation(repo),
  };
});

import { GET as listPaymentMethods, POST as recordPayment } from './route';
import { POST as refundPayment } from './[id]/refund/route';
import { authHeaders } from '../../../../test-support/auth-token';

function post(url: string, permissions: string[], body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: authHeaders(permissions),
    body: JSON.stringify(body),
  });
}

describe('payment route tender permissions', () => {
  it('refuses a customer-credit payment to someone who may only take cash', async () => {
    const response = await recordPayment(
      post(
        'http://localhost/api/v1/payments',
        ['payments.tender.record', 'sales.tender.cash'],
        { orderId: 'order-1', tenders: [{ tenderType: 'customer_credit', amountPiasters: 5000 }] },
      ),
    );

    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).toContain('sales.tender.customer_credit');
  });

  it('lets a cashier record the cash payment the token names', async () => {
    const response = await recordPayment(
      post(
        'http://localhost/api/v1/payments',
        ['payments.tender.record', 'sales.tender.cash'],
        { orderId: 'order-1', tenders: [{ tenderType: 'cash', amountPiasters: 5000 }] },
      ),
    );

    expect(response.status).not.toBe(403);
  });
});

describe('listing the payment methods a shop accepts', () => {
  it('lets a cashier who may take a sale read how the shop takes payment', async () => {
    const response = await listPaymentMethods(
      new NextRequest('http://localhost/api/v1/payments', {
        method: 'GET',
        headers: authHeaders(['sales.view']),
      }),
    );

    expect(response.status).not.toBe(403);
  });

  it('refuses someone with neither sales.view nor a provider permission', async () => {
    const response = await listPaymentMethods(
      new NextRequest('http://localhost/api/v1/payments', {
        method: 'GET',
        headers: authHeaders(['catalog.view']),
      }),
    );

    expect(response.status).toBe(403);
  });
});

describe('refund route approval', () => {
  it('refuses a refund to someone who may take payments but not approve one', async () => {
    const response = await refundPayment(
      post(
        'http://localhost/api/v1/payments/payment-1/refund',
        ['payments.tender.record', 'sales.create'],
        { transactionId: 'txn-1', amountPiasters: 1000, reason: 'customer changed their mind' },
      ),
      { params: Promise.resolve({ id: 'payment-1' }) },
    );

    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).toContain('sales.refund.approve');
  });
});
