import { describe, it, expect, vi } from 'vitest';
import { CreateSaleCommand, SaleTotalsError, type CreateSaleInput } from './use-cases';
import type { SaleLineOverridePort, SaleLineOverrideRecord, SalesSettingsPort } from './ports';
import { makeRepos } from './sales.test-support';

/**
 * A cashier changing a price or a quantity is an authority act, not an edit.
 * When the shop allows it, the change is recorded append-only with who, which
 * line, the old value, the new value and when; when it does not, the sale stops
 * with a code rather than quietly charging something else.
 */
function settings(overridesEnabled: boolean): SalesSettingsPort {
  return {
    getRefundApprovalThresholdPiasters: () => Promise.resolve(0),
    areLineOverridesEnabled: () => Promise.resolve(overridesEnabled),
  };
}

function recorder(): { port: SaleLineOverridePort; records: SaleLineOverrideRecord[] } {
  const records: SaleLineOverrideRecord[] = [];
  return {
    records,
    port: {
      append: vi.fn((r: SaleLineOverrideRecord) => {
        records.push(r);
        return Promise.resolve();
      }),
    },
  };
}

function build(
  repos: ReturnType<typeof makeRepos>,
  overrides: { enabled: boolean; port?: SaleLineOverridePort | null },
) {
  return new CreateSaleCommand(
    repos.orderRepo,
    repos.stockMovementRepo,
    repos.stockItemRepo,
    repos.batchRepo,
    repos.bundlePort,
    repos.loyaltyPort,
    null,
    null,
    null,
    null,
    null,
    overrides.port ?? null,
    settings(overrides.enabled),
  );
}

function input(overrides: Partial<CreateSaleInput> = {}): CreateSaleInput {
  return {
    companyId: 'c1',
    branchId: 'b1',
    cashierId: 'k1',
    warehouseId: 'w1',
    clientTxnId: 'txn-override',
    lines: [
      {
        productVariantId: 'v1',
        productId: 'p1',
        quantity: 2,
        unitPricePiasters: 5000,
        discountAmountPiasters: 0,
        taxAmountPiasters: 0,
        originalUnitPricePiasters: 6000,
        overrideReason: 'price tag was old',
      },
    ],
    payments: [{ tenderType: 'cash', amountPiasters: 10000 }],
    ...overrides,
  };
}

describe('sale line overrides — sales/line-overrides.test.ts', () => {
  it('records who changed which line, from what to what, and when', async () => {
    const repos = makeRepos();
    const rec = recorder();
    const { order } = await build(repos, { enabled: true, port: rec.port }).execute(input());

    expect(order.grandTotalPiasters).toBe(10000);
    expect(rec.records).toHaveLength(1);
    const record = rec.records[0];
    expect(record.field).toBe('unit_price');
    expect(record.originalValue).toBe(6000);
    expect(record.newValue).toBe(5000);
    expect(record.overriddenByUserId).toBe('k1');
    expect(record.productVariantId).toBe('v1');
    expect(record.orderId).toBe(order.id);
    expect(record.reason).toBe('price tag was old');
    expect(Date.parse(record.occurredAt)).toBeGreaterThan(0);
  });

  it('records a quantity change separately from a price change', async () => {
    const repos = makeRepos();
    const rec = recorder();
    await build(repos, { enabled: true, port: rec.port }).execute(
      input({
        lines: [
          {
            productVariantId: 'v1',
            productId: 'p1',
            quantity: 1,
            unitPricePiasters: 5000,
            originalQuantity: 3,
            discountAmountPiasters: 0,
            taxAmountPiasters: 0,
          },
        ],
        payments: [{ tenderType: 'cash', amountPiasters: 5000 }],
      }),
    );
    expect(rec.records).toHaveLength(1);
    expect(rec.records[0].field).toBe('quantity');
    expect(rec.records[0].originalValue).toBe(3);
    expect(rec.records[0].newValue).toBe(1);
  });

  it('refuses an override when the shop has not switched it on', async () => {
    const repos = makeRepos();
    const rec = recorder();
    const attempt = build(repos, { enabled: false, port: rec.port }).execute(input());
    await expect(attempt).rejects.toBeInstanceOf(SaleTotalsError);
    await expect(attempt).rejects.toMatchObject({ code: 'OVERRIDE_NOT_ALLOWED' });
    expect(repos.orderRepo.save).not.toHaveBeenCalled();
    expect(rec.records).toHaveLength(0);
  });

  it('records nothing for a sale nobody overrode', async () => {
    const repos = makeRepos();
    const rec = recorder();
    await build(repos, { enabled: true, port: rec.port }).execute(
      input({
        lines: [
          {
            productVariantId: 'v1',
            productId: 'p1',
            quantity: 1,
            unitPricePiasters: 10000,
            discountAmountPiasters: 0,
            taxAmountPiasters: 0,
          },
        ],
        payments: [{ tenderType: 'cash', amountPiasters: 10000 }],
      }),
    );
    expect(rec.records).toHaveLength(0);
  });

  it('keeps the original value when the same line is overridden twice', async () => {
    const repos = makeRepos();
    const rec = recorder();
    await build(repos, { enabled: true, port: rec.port }).execute(input());
    await build(repos, { enabled: true, port: rec.port }).execute(
      input({
        clientTxnId: 'txn-override-2',
        lines: [
          {
            productVariantId: 'v1',
            productId: 'p1',
            quantity: 2,
            unitPricePiasters: 4500,
            discountAmountPiasters: 0,
            taxAmountPiasters: 0,
            originalUnitPricePiasters: 6000,
          },
        ],
      }),
    );
    expect(rec.records).toHaveLength(2);
    expect(rec.records[0].originalValue).toBe(6000);
    expect(rec.records[1].originalValue).toBe(6000);
    expect(rec.records[1].newValue).toBe(4500);
  });
});
