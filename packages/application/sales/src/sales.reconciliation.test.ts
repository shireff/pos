import { describe, it, expect, vi } from 'vitest';
import { CreateSaleCommand, SaleTotalsError, type CreateSaleInput } from './use-cases';
import type { SaleReconciliationEntry, SaleReconciliationPort } from './ports';
import { makeRepos } from './sales.test-support';

/**
 * The three layers of totals reconciliation, from the sale path's side:
 * a sale cannot complete with figures that do not add up, the refusal says
 * which figure is wrong and loses nothing, and every attempt is recorded.
 */
function baseInput(overrides: Partial<CreateSaleInput> = {}): CreateSaleInput {
  return {
    companyId: 'c1',
    branchId: 'b1',
    cashierId: 'k1',
    warehouseId: 'w1',
    clientTxnId: 'txn-recon',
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
    ...overrides,
  };
}

function build(repos: ReturnType<typeof makeRepos>, log: SaleReconciliationPort | null = null) {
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
    log,
  );
}

function recordingLog(): { port: SaleReconciliationPort; entries: SaleReconciliationEntry[] } {
  const entries: SaleReconciliationEntry[] = [];
  return {
    entries,
    port: {
      record: vi.fn((entry: SaleReconciliationEntry) => {
        entries.push(entry);
        return Promise.resolve();
      }),
    },
  };
}

describe('sale totals reconciliation — sales/reconciliation.test.ts', () => {
  it('refuses a discount larger than the items, before writing anything', async () => {
    const repos = makeRepos();
    const log = recordingLog();
    const attempt = build(repos, log.port).execute(
      baseInput({
        lines: [
          {
            productVariantId: 'v1',
            productId: 'p1',
            quantity: 1,
            unitPricePiasters: 10000,
            discountAmountPiasters: 12000,
            taxAmountPiasters: 0,
          },
        ],
        payments: [],
      }),
    );
    await expect(attempt).rejects.toBeInstanceOf(SaleTotalsError);
    await expect(attempt).rejects.toMatchObject({ code: 'DISCOUNT_EXCEEDS_SUBTOTAL', field: 'discount' });
    expect(repos.orderRepo.save).not.toHaveBeenCalled();
    expect(repos.stockMovementRepo.append).not.toHaveBeenCalled();
  });

  it('tells the cashier which figure is wrong in words they can act on', async () => {
    const repos = makeRepos();
    const error = await build(repos)
      .execute(
        baseInput({
          lines: [
            {
              productVariantId: 'v1',
              productId: 'p1',
              quantity: 1,
              unitPricePiasters: 10000,
              discountAmountPiasters: 12000,
              taxAmountPiasters: 0,
            },
          ],
          payments: [],
        }),
      )
      .catch((e: unknown) => e as SaleTotalsError);
    expect((error as SaleTotalsError).message).toMatch(/larger than the items/);
    expect((error as SaleTotalsError).message).toMatch(/Reduce the discount/);
  });

  it('records the blocked attempt with the sale identity and the four figures', async () => {
    const repos = makeRepos();
    const log = recordingLog();
    await build(repos, log.port)
      .execute(
        baseInput({
          lines: [
            {
              productVariantId: 'v1',
              productId: 'p1',
              quantity: 1,
              unitPricePiasters: 10000,
              discountAmountPiasters: 12000,
              taxAmountPiasters: 0,
            },
          ],
          payments: [],
        }),
      )
      .catch(() => undefined);
    expect(log.entries).toHaveLength(1);
    const entry = log.entries[0];
    expect(entry.outcome).toBe('blocked');
    expect(entry.clientTxnId).toBe('txn-recon');
    expect(entry.subtotalPiasters).toBe(10000);
    expect(entry.discountTotalPiasters).toBe(12000);
    expect(entry.issues.some((i) => i.code === 'DISCOUNT_EXCEEDS_SUBTOTAL')).toBe(true);
  });

  it('records a sale that proceeded, with its notes', async () => {
    const repos = makeRepos();
    const log = recordingLog();
    await build(repos, log.port).execute(
      baseInput({
        lines: [
          {
            productVariantId: 'v1',
            productId: 'p1',
            quantity: 1,
            unitPricePiasters: 10000,
            discountAmountPiasters: 0,
            taxAmountPiasters: 0,
            costSnapshotPiasters: 0,
          },
        ],
      }),
    );
    expect(log.entries[0].outcome).toBe('proceeded');
    expect(log.entries[0].issues.some((i) => i.code === 'UNKNOWN_COST')).toBe(true);
  });

  it('completes a zero-total giveaway with no payment at all', async () => {
    const repos = makeRepos();
    const { order } = await build(repos).execute(
      baseInput({
        lines: [
          {
            productVariantId: 'v1',
            productId: 'p1',
            quantity: 1,
            unitPricePiasters: 10000,
            discountAmountPiasters: 10000,
            taxAmountPiasters: 0,
          },
        ],
        payments: [],
      }),
    );
    expect(order.status).toBe('completed');
    expect(order.grandTotalPiasters).toBe(0);
    expect(order.tenderedPiasters).toBe(0);
    expect(order.changePiasters).toBe(0);
    expect(repos.stockMovementRepo.append).toHaveBeenCalledTimes(1);
  });

  it('still refuses a sale with no payment when there is something to pay', async () => {
    const repos = makeRepos();
    await expect(build(repos).execute(baseInput({ payments: [] }))).rejects.toThrow(
      /at least one payment/,
    );
  });

  it('never lets a recording failure block a sale', async () => {
    const repos = makeRepos();
    const log: SaleReconciliationPort = { record: vi.fn().mockRejectedValue(new Error('db down')) };
    const { order } = await build(repos, log).execute(baseInput());
    expect(order.status).toBe('completed');
  });
});
