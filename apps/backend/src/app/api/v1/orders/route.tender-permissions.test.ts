/**
 * The sale route's tender guard.
 *
 * The register hides a tender the session does not carry, but hiding a button
 * is a courtesy: the route is what refuses. These tests post past the screen,
 * the way a client that ignores the UI would, and assert the refusal comes from
 * the tender code rather than the coarse sales.create entry check.
 *
 * No HTTP server: the handler is called directly, the way the other permission
 * tests in this directory do it.
 */
import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

// The guard runs before anything touches the database or the license, so these
// only need to exist, not to work.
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
  };
});

import { POST } from './route';
import { assertTenderPermissions } from '../../../../lib/sales-permissions';
import { authHeaders } from '../../../../test-support/auth-token';

function saleBody(tenderType: string) {
  return {
    branchId: 'branch-1',
    clientTxnId: 'txn-tender-guard-1',
    lines: [
      {
        productVariantId: 'variant-1',
        productId: 'product-1',
        quantity: 1,
        unitPricePiasters: 1000,
        discountAmountPiasters: 0,
      },
    ],
    payments: [{ tenderType, amountPiasters: 1000 }],
  };
}

function request(permissions: string[], tenderType: string): NextRequest {
  return new NextRequest('http://localhost/api/v1/orders', {
    method: 'POST',
    headers: authHeaders(permissions),
    body: JSON.stringify(saleBody(tenderType)),
  });
}

describe('sale route tender permissions', () => {
  it('refuses a credit sale to a cashier who may take payments but not customer credit', async () => {
    const response = await POST(
      request(['sales.create', 'payments.tender.record', 'sales.tender.cash'], 'customer_credit'),
    );

    expect(response.status).toBe(403);
    const payload = await response.json();
    expect(JSON.stringify(payload)).toContain('sales.tender.customer_credit');
  });

  it('lets the same cashier record a cash payment', async () => {
    // Not a 403 is the whole assertion: past the guard the request may fail for
    // reasons this test does not own (no database, no license).
    const response = await POST(
      request(['sales.create', 'payments.tender.record', 'sales.tender.cash'], 'cash'),
    );

    expect(response.status).not.toBe(403);
  });
});

describe('tender guard wildcard', () => {
  it('allows an Owner holding * every tender type', async () => {
    await expect(
      assertTenderPermissions(
        request(['*'], 'cash'),
        ['cash', 'card', 'customer_credit', 'store_credit', 'bank_transfer'],
      ),
    ).resolves.toBeUndefined();
  });

  it('refuses the tender the token does not name, even when it names another', async () => {
    await expect(
      assertTenderPermissions(request(['sales.tender.cash'], 'cash'), ['customer_credit']),
    ).rejects.toThrow(/sales\.tender\.customer_credit/);
  });
});
