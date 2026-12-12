import { describe, it, expect, vi } from 'vitest';
import { CreateSaleCommand, CreditSaleRefusedError, type CreateSaleInput } from './use-cases';
import type { CustomerCreditPort } from './ports';
import { makeRepos } from './sales.test-support';

/**
 * A credit sale is a debt, and a debt has to be recorded before the goods leave.
 */
function creditPort(
  outcome: 'allow' | 'refuse' | 'approval_required' = 'allow',
): { port: CustomerCreditPort; calls: Parameters<CustomerCreditPort['chargeForSale']>[0][] } {
  const calls: Parameters<CustomerCreditPort['chargeForSale']>[0][] = [];
  return {
    calls,
    port: {
      chargeForSale: vi.fn((input) => {
        calls.push(input);
        if (outcome === 'refuse') {
          return Promise.reject(
            new CreditSaleRefusedError(
              'CREDIT_LIMIT_EXCEEDED',
              'This sale would put the customer at 12000 piasters against a limit of 10000.',
            ),
          );
        }
        if (outcome === 'approval_required') {
          return Promise.reject(
            new CreditSaleRefusedError('CREDIT_APPROVAL_REQUIRED', 'Needs a manager approval.'),
          );
        }
        return Promise.resolve({ balancePiasters: input.amountPiasters, limitPiasters: 10000 });
      }),
    },
  };
}

function build(repos: ReturnType<typeof makeRepos>, port: CustomerCreditPort | null) {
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
    undefined,
    undefined,
    port,
  );
}

function input(overrides: Partial<CreateSaleInput> = {}): CreateSaleInput {
  return {
    companyId: 'c1',
    branchId: 'b1',
    cashierId: 'k1',
    warehouseId: 'w1',
    clientTxnId: 'txn-credit',
    customerId: 'cust-1',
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
    payments: [{ tenderType: 'customer_credit', amountPiasters: 10000 }],
    ...overrides,
  };
}

describe('credit sale on account — sales/credit.test.ts', () => {
  it('posts the charge to the account before the sale is written', async () => {
    const repos = makeRepos();
    const credit = creditPort('allow');
    const { order } = await build(repos, credit.port).execute(input());
    expect(order.status).toBe('completed');
    expect(credit.calls).toHaveLength(1);
    expect(credit.calls[0].customerId).toBe('cust-1');
    expect(credit.calls[0].amountPiasters).toBe(10000);
    expect(credit.calls[0].orderId).toBe('txn-credit');
  });

  it('does not write the sale when the limit refuses it', async () => {
    const repos = makeRepos();
    const credit = creditPort('refuse');
    await expect(build(repos, credit.port).execute(input())).rejects.toBeInstanceOf(
      CreditSaleRefusedError,
    );
    expect(repos.orderRepo.save).not.toHaveBeenCalled();
    expect(repos.stockMovementRepo.append).not.toHaveBeenCalled();
  });

  it('does not write the sale when an approval is required and missing', async () => {
    const repos = makeRepos();
    const credit = creditPort('approval_required');
    await expect(build(repos, credit.port).execute(input())).rejects.toMatchObject({
      code: 'CREDIT_APPROVAL_REQUIRED',
    });
    expect(repos.orderRepo.save).not.toHaveBeenCalled();
  });

  it('passes the named approver to the charge', async () => {
    const repos = makeRepos();
    const credit = creditPort('allow');
    await build(repos, credit.port).execute(input({ creditApprovedByUserId: 'manager-1' }));
    expect(credit.calls[0].approvedByUserId).toBe('manager-1');
  });

  it('refuses a credit sale with no customer to put it on', async () => {
    const repos = makeRepos();
    const credit = creditPort('allow');
    await expect(
      build(repos, credit.port).execute(input({ customerId: null })),
    ).rejects.toMatchObject({ code: 'CREDIT_NEEDS_CUSTOMER' });
    expect(repos.orderRepo.save).not.toHaveBeenCalled();
  });

  it('charges only the credit part of a split tender', async () => {
    const repos = makeRepos();
    const credit = creditPort('allow');
    await build(repos, credit.port).execute(
      input({
        payments: [
          { tenderType: 'cash', amountPiasters: 4000 },
          { tenderType: 'customer_credit', amountPiasters: 6000 },
        ],
      }),
    );
    expect(credit.calls[0].amountPiasters).toBe(6000);
  });

  it('does not touch the account for a cash sale', async () => {
    const repos = makeRepos();
    const credit = creditPort('allow');
    await build(repos, credit.port).execute(
      input({ payments: [{ tenderType: 'cash', amountPiasters: 10000 }] }),
    );
    expect(credit.calls).toHaveLength(0);
  });
});
