import { describe, expect, it, vi } from 'vitest';
import { TaxRule } from '@packages/domain-tax';
import { Order, ReturnIntegrityPolicy } from '@packages/domain-sales';
import { CreateSaleCommand } from './use-cases';
import { makeRepos } from './sales.test-support';
import type { TaxExemptionReaderPort, TaxRuleRepository } from './ports';

/** A 14% rule set, the Egyptian standard rate. */
function taxRules(): TaxRuleRepository {
  const rule = TaxRule.create({
    companyId: 'c1',
    name: 'ضريبة القيمة المضافة 14%',
    rateBasisPoints: 1400,
    appliesTo: 'all',
    scopeIds: [],
    priority: 0,
    isActive: true,
  });
  return {
    findById: vi.fn(),
    findByCompany: vi.fn().mockResolvedValue([rule]),
    save: vi.fn(),
  } as unknown as TaxRuleRepository;
}

function reader(
  exemptions: Record<string, { treatment: 'exempt' | 'zero_rated'; entryCode: string }>,
): TaxExemptionReaderPort {
  return {
    findForProducts: vi.fn(async (_companyId: string, productIds: string[]) => {
      const map = new Map<string, { treatment: 'exempt' | 'zero_rated'; entryCode: string }>();
      for (const id of productIds) {
        const hit = exemptions[id];
        if (hit) map.set(id, hit);
      }
      return map;
    }),
  };
}

function saleCommand(exemptionReader: TaxExemptionReaderPort | null) {
  const repos = makeRepos();
  const command = new CreateSaleCommand(
    repos.orderRepo,
    repos.stockMovementRepo,
    repos.stockItemRepo,
    repos.batchRepo,
    null,
    null,
    null,
    null,
    taxRules(),
    null,
    null,
    null,
    undefined,
    undefined,
    exemptionReader,
  );
  return { repos, command };
}

const BASE_SALE = {
  companyId: 'c1',
  branchId: 'b1',
  cashierId: 'k1',
  warehouseId: 'w1',
  clientTxnId: 'txn-1',
  lines: [
    {
      productVariantId: 'v1',
      productId: 'p1',
      quantity: 1,
      unitPricePiasters: 10000,
      costSnapshotPiasters: 0,
    },
  ],
};

describe('exemption in the sale path', () => {
  it('taxes a normal product at the rule rate', async () => {
    const { command } = saleCommand(reader({}));
    const { order } = await command.execute({
      ...BASE_SALE,
      payments: [{ tenderType: 'cash', amountPiasters: 11400 }],
    });

    expect(order.lines[0].taxAmountPiasters).toBe(1400);
    expect(order.lines[0].taxTreatment).toBe('standard');
    expect(order.lines[0].taxExemptionCode).toBeNull();
  });

  it('records an exempt line with no tax and the entry it was exempted under', async () => {
    const { command } = saleCommand(
      reader({ p1: { treatment: 'exempt', entryCode: 'eg-exempt-19' } }),
    );
    const { order } = await command.execute({
      ...BASE_SALE,
      payments: [{ tenderType: 'cash', amountPiasters: 10000 }],
    });

    expect(order.lines[0].taxAmountPiasters).toBe(0);
    expect(order.lines[0].taxTreatment).toBe('exempt');
    expect(order.lines[0].taxExemptionCode).toBe('eg-exempt-19');
    expect(order.taxTotalPiasters).toBe(0);
    expect(order.grandTotalPiasters).toBe(10000);
  });

  it('keeps a zero-rated line distinguishable from an exempt one', async () => {
    const { command } = saleCommand(
      reader({ p1: { treatment: 'zero_rated', entryCode: 'sa-zero-medicines' } }),
    );
    const { order } = await command.execute({
      ...BASE_SALE,
      payments: [{ tenderType: 'cash', amountPiasters: 10000 }],
    });

    expect(order.lines[0].taxTreatment).toBe('zero_rated');
    expect(order.lines[0].taxExemptionCode).toBe('sa-zero-medicines');
    expect(order.lines[0].taxAmountPiasters).toBe(0);
  });

  it('does not let the till claim an exemption the product does not carry', async () => {
    const { command } = saleCommand(reader({}));
    const { order } = await command.execute({
      ...BASE_SALE,
      lines: [{ ...BASE_SALE.lines[0], taxAmountPiasters: 0 }],
      payments: [{ tenderType: 'cash', amountPiasters: 11400 }],
    });

    // The engine overrides what the caller passed: the product record is the
    // authority, and it carries no exemption.
    expect(order.lines[0].taxTreatment).toBe('standard');
    expect(order.lines[0].taxAmountPiasters).toBe(1400);
  });
});

describe('the return guarantee rides on ReturnIntegrityPolicy', () => {
  function soldLine(input: { taxAmountPiasters: number; treatment: 'standard' | 'exempt' }) {
    const order = Order.complete({
      companyId: 'c1',
      branchId: 'b1',
      cashierId: 'k1',
      clientTxnId: `txn-${input.treatment}`,
      customerId: null,
      shiftSessionId: null,
      subtotalPiasters: 10000,
      discountTotalPiasters: 0,
      taxTotalPiasters: input.taxAmountPiasters,
      grandTotalPiasters: 10000 + input.taxAmountPiasters,
      lines: [
        {
          productVariantId: 'v1',
          batchId: null,
          quantity: 2,
          unitPricePiasters: 5000,
          discountAmountPiasters: 0,
          taxAmountPiasters: input.taxAmountPiasters,
          costSnapshotPiasters: 0,
          taxTreatment: input.treatment,
          taxExemptionCode: input.treatment === 'exempt' ? 'eg-exempt-19' : null,
        },
      ],
      payments: [
        {
          tenderType: 'cash',
          amountPiasters: 10000 + input.taxAmountPiasters,
          providerReference: null,
        },
      ],
    });
    return order.lines[0];
  }

  it('refunds the tax the customer paid even though the product is exempt now', () => {
    // Sold at the standard rate; the shop marked the product exempt afterwards.
    // The invoice said 11,400 and the refund has to be 11,400.
    const line = soldLine({ taxAmountPiasters: 1400, treatment: 'standard' });
    expect(ReturnIntegrityPolicy.refundForQuantity(line, 2)).toBe(11400);
    expect(ReturnIntegrityPolicy.refundForQuantity(line, 1)).toBe(5700);
  });

  it('refunds no tax on a line that was sold exempt, whatever the product says now', () => {
    const line = soldLine({ taxAmountPiasters: 0, treatment: 'exempt' });
    expect(ReturnIntegrityPolicy.refundForQuantity(line, 2)).toBe(10000);
    expect(ReturnIntegrityPolicy.refundForQuantity(line, 1)).toBe(5000);
  });
});
