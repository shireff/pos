/**
 * A standard tax invoice is refused before the sale happens when the buyer is
 * not identified well enough to name on one (docs/Buyer_Identity.md).
 *
 * The refusal is the point: the sale has not moved any stock or taken any money
 * yet, so the cashier can fill in the missing field with the customer standing
 * at the counter. The alternative — printing the document and correcting it
 * later — hands the customer a paper they cannot deduct tax against.
 */
import { describe, expect, it } from 'vitest';
import {
  BuyerIdentityIncompleteError,
  CreateSaleCommand,
  ShopNotVatRegisteredError,
  type CreateSaleInput,
} from './use-cases';
import { makeRepos } from './sales.test-support';
import type { BuyerIdentity } from '@packages/domain-tax';

const egyptianBuyer: BuyerIdentity = {
  name: 'شركة النيل للتجارة',
  type: 'business',
  taxRegistrationNumber: '102010201',
  commercialRegisterNumber: '12345',
  address: {
    countryCode: 'EG',
    governorate: 'الجيزة',
    city: 'الدقي',
    street: 'شارع نبيل الوقاد',
    buildingNumber: '17',
  },
};

function baseInput(overrides: Partial<CreateSaleInput> = {}): CreateSaleInput {
  return {
    companyId: 'c1',
    branchId: 'b1',
    cashierId: 'k1',
    warehouseId: 'w1',
    clientTxnId: 'txn-standard-1',
    lines: [
      {
        productVariantId: 'v1',
        productId: 'p1',
        quantity: 1,
        unitPricePiasters: 10000,
        discountAmountPiasters: 0,
        taxAmountPiasters: 1400,
      },
    ],
    payments: [{ tenderType: 'cash', amountPiasters: 11400 }],
    ...overrides,
  };
}

function build(repos: ReturnType<typeof makeRepos>): CreateSaleCommand {
  return new CreateSaleCommand(
    repos.orderRepo,
    repos.stockMovementRepo,
    repos.stockItemRepo,
    repos.batchRepo,
    repos.bundlePort,
    repos.loyaltyPort,
  );
}

describe('CreateSaleCommand — the buyer a standard tax invoice names', () => {
  it('refuses a standard invoice with no buyer, before anything moves', async () => {
    const repos = makeRepos();
    const command = build(repos);
    await expect(
      command.execute(baseInput({ invoiceKind: 'standard', market: 'EG' })),
    ).rejects.toBeInstanceOf(BuyerIdentityIncompleteError);
    expect(repos.orderRepo.save).not.toHaveBeenCalled();
    expect(repos.stockMovementRepo.append).not.toHaveBeenCalled();
  });

  it('names the missing field in the refusal', async () => {
    const repos = makeRepos();
    try {
      await build(repos).execute(
        baseInput({
          invoiceKind: 'standard',
          market: 'EG',
          buyer: { ...egyptianBuyer, taxRegistrationNumber: null },
        }),
      );
      throw new Error('the sale should have been refused');
    } catch (error) {
      expect(error).toBeInstanceOf(BuyerIdentityIncompleteError);
      const problems = (error as BuyerIdentityIncompleteError).problems;
      expect(problems.map((problem) => problem.field)).toContain('taxRegistrationNumber');
    }
  });

  it('completes a standard invoice and keeps the buyer as the sale recorded them', async () => {
    const repos = makeRepos();
    const { order } = await build(repos).execute(
      baseInput({ invoiceKind: 'standard', market: 'EG', buyer: egyptianBuyer }),
    );
    expect(order.invoiceKind).toBe('standard');
    expect(order.buyer).toMatchObject(egyptianBuyer);
  });

  it('treats a sale that names no kind as simplified, which is what the till sells all day', async () => {
    const repos = makeRepos();
    const { order } = await build(repos).execute(baseInput());
    expect(order.invoiceKind).toBe('simplified');
    expect(order.buyer).toBeNull();
  });

  it('leaves a simplified sale alone even when the shop recorded a buyer', async () => {
    const repos = makeRepos();
    const { order } = await build(repos).execute(
      baseInput({ invoiceKind: 'simplified', buyer: egyptianBuyer }),
    );
    expect(order.invoiceKind).toBe('simplified');
    // The identity is stored on the sale so a reprint cannot lose it, but the
    // document does not print a buyer block for it.
    expect(order.buyer).toMatchObject(egyptianBuyer);
  });

  it('issues a standard invoice to a business buyer at a registered shop without being told to', async () => {
    const repos = makeRepos();
    const { order } = await build(repos).execute(
      baseInput({ clientTxnId: 'txn-auto-standard', shopVatRegistered: true, buyer: egyptianBuyer }),
    );
    expect(order.invoiceKind).toBe('standard');
  });

  it('keeps a consumer sale simplified at a registered shop', async () => {
    const repos = makeRepos();
    const { order } = await build(repos).execute(
      baseInput({ clientTxnId: 'txn-consumer', shopVatRegistered: true }),
    );
    expect(order.invoiceKind).toBe('simplified');
  });

  it('refuses a standard tax invoice from a shop that is not registered for VAT', async () => {
    const repos = makeRepos();
    await expect(
      build(repos).execute(
        baseInput({
          clientTxnId: 'txn-unregistered',
          shopVatRegistered: false,
          invoiceKind: 'standard',
          buyer: egyptianBuyer,
        }),
      ),
    ).rejects.toBeInstanceOf(ShopNotVatRegisteredError);
    expect(repos.orderRepo.save).not.toHaveBeenCalled();
  });

  it('issues a plain simplified invoice at a shop that is not registered, whatever the buyer', async () => {
    const repos = makeRepos();
    const { order } = await build(repos).execute(
      baseInput({ clientTxnId: 'txn-unregistered-auto', shopVatRegistered: false, buyer: egyptianBuyer }),
    );
    expect(order.invoiceKind).toBe('simplified');
  });

  it('applies the Saudi rule when the branch is Saudi', async () => {
    const repos = makeRepos();
    await expect(
      build(repos).execute(
        baseInput({
          clientTxnId: 'txn-sa-1',
          invoiceKind: 'standard',
          market: 'SA',
          buyer: {
            name: 'Riyadh Trading Est.',
            type: 'business',
            taxRegistrationNumber: '31111111110000',
            address: {
              countryCode: 'SA',
              city: 'Riyadh',
              district: 'Al Olaya',
              street: 'King Fahd Road',
              buildingNumber: '7421',
              postalCode: '12211',
            },
          },
        }),
      ),
    ).rejects.toBeInstanceOf(BuyerIdentityIncompleteError);
  });
});
