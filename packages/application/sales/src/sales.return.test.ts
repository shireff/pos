import { describe, it, expect, vi } from 'vitest';
import { ProcessReturnCommand, ApproveReturnCommand, RejectReturnCommand } from './use-cases';
import type { SalesSettingsPort } from './ports';
import { makeRepos, completedOrder } from './sales.test-support';

const ORDER_ID = 'o1';

function settingsWith(thresholdPiasters: number): SalesSettingsPort {
  return { getRefundApprovalThresholdPiasters: vi.fn().mockResolvedValue(thresholdPiasters) };
}

describe('ProcessReturnCommand — sales/return.test.ts', () => {
  // A fresh order per test: completing a return moves the order's status, and a
  // shared instance would make each test depend on the one before it.
  const freshOrder = () => completedOrder({ id: ORDER_ID, clientTxnId: 'txn-r' });

  function build(repos: ReturnType<typeof makeRepos>, threshold = 10000) {
    return new ProcessReturnCommand(
      repos.orderRepo,
      repos.returnRepo,
      repos.stockMovementRepo,
      repos.stockItemRepo,
      repos.loyaltyPort,
      null,
      settingsWith(threshold),
    );
  }

  function input(order: ReturnType<typeof freshOrder>, overrides: Record<string, unknown> = {}) {
    return {
      companyId: 'c1',
      orderId: ORDER_ID,
      returnedByUserId: 'k1',
      reason: 'customer changed mind',
      warehouseId: 'w1',
      lines: [{ orderLineId: order.lines[0].id, returnQuantity: 1 }],
      ...overrides,
    };
  }

  it('auto-approves and reverses inventory below threshold (BR-SAL-005)', async () => {
    const order = freshOrder();
    const repos = makeRepos({ findOrderById: order });
    const { returnEntity, autoApproved } = await build(repos, 10000).execute(input(order));
    expect(autoApproved).toBe(true);
    expect(returnEntity.status).toBe('approved');
    expect(repos.stockMovementRepo.append).toHaveBeenCalled();
    expect(repos.loyaltyPort.reverseOnReturn).toHaveBeenCalled();
  });

  it('requires approval above threshold; stock NOT affected until approved (BR-RET-002)', async () => {
    const order = freshOrder();
    const repos = makeRepos({ findOrderById: order });
    const { returnEntity, autoApproved } = await build(repos, 5000).execute(input(order));
    expect(autoApproved).toBe(false);
    expect(returnEntity.status).toBe('pending_approval');
    expect(repos.stockMovementRepo.append).not.toHaveBeenCalled();
    expect(repos.loyaltyPort.reverseOnReturn).not.toHaveBeenCalled();
  });

  it('approving a pending return restores stock and reverses loyalty (BR-SAL-007)', async () => {
    const order = freshOrder();
    const repos = makeRepos({ findOrderById: order });
    const created = await build(repos, 5000).execute(input(order));
    const returnId = created.returnEntity.id;
    const pending = vi.fn().mockResolvedValue(created.returnEntity);
    const approved = await new ApproveReturnCommand(
      repos.orderRepo,
      { ...repos.returnRepo, findById: pending },
      repos.stockMovementRepo,
      repos.stockItemRepo,
      repos.loyaltyPort,
    ).execute({ companyId: 'c1', orderId: ORDER_ID, returnId, approvedByUserId: 'owner', warehouseId: 'w1' });
    expect(approved.status).toBe('approved');
    expect(repos.stockMovementRepo.append).toHaveBeenCalled();
    expect(repos.loyaltyPort.reverseOnReturn).toHaveBeenCalled();
  });

  it('rejected return has zero stock or loyalty effect (BR-RET-003)', async () => {
    const order = freshOrder();
    const repos = makeRepos({ findOrderById: order });
    const created = await build(repos, 5000).execute(input(order));
    const rejected = await new RejectReturnCommand({
      ...repos.returnRepo,
      findById: vi.fn().mockResolvedValue(created.returnEntity),
    }).execute({ companyId: 'c1', orderId: ORDER_ID, returnId: created.returnEntity.id, rejectedByUserId: 'mgr' });
    expect(rejected.status).toBe('rejected');
    expect(repos.stockMovementRepo.append).not.toHaveBeenCalled();
    expect(repos.loyaltyPort.reverseOnReturn).not.toHaveBeenCalled();
  });

  it('blocks a return with no original order reference (BR-RET-001)', async () => {
    const repos = makeRepos({ findOrderById: null });
    const order = freshOrder();
    await expect(
      build(repos, 10000).execute(input(order, { orderId: 'missing' })),
    ).rejects.toThrow(/not found/);
  });
});
