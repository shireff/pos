import { describe, expect, it } from 'vitest';
import { CreateSaleLineSchema, CreateSaleSchema, ProcessReturnLineSchema } from './sales.schemas';

/**
 * The wire contract for a quantity.
 *
 * A shop sells 1.25 kg of meat and 12.48 litres of fuel, so the sale line has to
 * accept a decimal; it stores thousandths, so anything finer is refused with a
 * message that names the field. These are the two halves of the same rule
 * (BR-XCT-009), and both reach a cashier: one lets the sale through, the other
 * explains what to retype.
 */
const baseLine = {
  productVariantId: 'variant-1',
  productId: 'product-1',
  unitPricePiasters: 333,
};

const baseSale = {
  branchId: 'branch-1',
  clientTxnId: 'txn-1',
  lines: [baseLine],
  payments: [{ tenderType: 'cash' as const, amountPiasters: 1000 }],
};

describe('a sale line quantity', () => {
  it('accepts a weight and a volume, which an integer quantity made impossible', () => {
    expect(CreateSaleLineSchema.safeParse({ ...baseLine, quantity: 1.25 }).success).toBe(true);
    expect(CreateSaleLineSchema.safeParse({ ...baseLine, quantity: 12.48 }).success).toBe(true);
    expect(CreateSaleLineSchema.safeParse({ ...baseLine, quantity: 0.001 }).success).toBe(true);
    // A whole count is still a quantity: nothing that worked before may stop.
    expect(CreateSaleLineSchema.safeParse({ ...baseLine, quantity: 3 }).success).toBe(true);
  });

  it('refuses a quantity finer than the system stores, naming the field', () => {
    const parsed = CreateSaleLineSchema.safeParse({ ...baseLine, quantity: 1.2345 });
    expect(parsed.success).toBe(false);
    const message = parsed.success ? '' : parsed.error.issues.map((i) => i.message).join(' ');
    expect(message).toMatch(/quantity/);
    expect(message).toMatch(/1\.25/);
  });

  it('still refuses zero, a negative and a value that is not a number', () => {
    for (const quantity of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(CreateSaleLineSchema.safeParse({ ...baseLine, quantity }).success).toBe(false);
    }
  });

  it('carries the scanned quantity a cashier overrode as a decimal too', () => {
    const line = { ...baseLine, quantity: 1.25, originalQuantity: 1.3, overrideReason: 'weighed' };
    expect(CreateSaleLineSchema.safeParse(line).success).toBe(true);
    expect(
      CreateSaleLineSchema.safeParse({ ...line, originalQuantity: 1.2345 }).success,
    ).toBe(false);
  });
});

describe('a sale with a weighed line', () => {
  it('validates end to end through the request body the till posts', () => {
    const parsed = CreateSaleSchema.safeParse({
      ...baseSale,
      lines: [
        { ...baseLine, quantity: 1.25 },
        { ...baseLine, productVariantId: 'variant-2', quantity: 12.48, unitPricePiasters: 1600 },
      ],
      payments: [{ tenderType: 'cash', amountPiasters: 100_000 }],
    });
    expect(parsed.success).toBe(true);
  });
});

describe('a return line quantity', () => {
  it('takes back a weight, not only a count', () => {
    expect(
      ProcessReturnLineSchema.safeParse({ orderLineId: 'line-1', returnQuantity: 0.5 }).success,
    ).toBe(true);
    expect(
      ProcessReturnLineSchema.safeParse({ orderLineId: 'line-1', returnQuantity: 1.2345 }).success,
    ).toBe(false);
  });
});
