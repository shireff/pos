import { Result } from '@packages/shared-kernel';
import { Order } from '../aggregates';
import { TenderType, RefundMethod, ReturnStatus } from '../value-objects';
import { ReverseLoyaltyPointsCommand } from '../domain-events';

export interface TenderLike {
  tenderType: TenderType;
  amountPiasters: number;
}

/**
 * TenderValidator decides whether a set of tenders may settle an order.
 *
 * The customer must hand over at least the amount due (BR-SAL-003), and only
 * cash may be over-tendered: a card or wallet charge above the amount due is
 * money taken from the customer that the shop has no way to hand back, while
 * cash above the amount due is change, which is the normal way a counter works.
 * Enforced at the domain layer, not just in the register UI.
 */
export class TenderValidator {
  public static validate(
    tenders: ReadonlyArray<TenderLike>,
    grandTotalPiasters: number,
  ): Result<void, string> {
    if (tenders.length === 0) {
      return Result.fail('At least one tender is required');
    }
    const nonPositive = tenders.find((t) => t.amountPiasters <= 0);
    if (nonPositive) {
      return Result.fail(`Tender amount must be positive for ${nonPositive.tenderType}`);
    }

    const nonCashSum = tenders
      .filter((t) => t.tenderType !== 'cash')
      .reduce((acc, t) => acc + t.amountPiasters, 0);
    if (nonCashSum > grandTotalPiasters) {
      return Result.fail(
        `Non-cash tender (${nonCashSum} piasters) cannot exceed the grand total (${grandTotalPiasters} piasters); only cash may be over-tendered`,
      );
    }

    const sum = tenders.reduce((acc, t) => acc + t.amountPiasters, 0);
    if (sum < grandTotalPiasters) {
      return Result.fail(
        `Tender sum (${sum} piasters) is short of the grand total (${grandTotalPiasters} piasters)`,
      );
    }
    return Result.ok(undefined);
  }

  /**
   * The change the cashier must hand back: what the customer tendered beyond the
   * amount due. Never negative, so an exact tender returns 0.
   */
  public static change(
    tenders: ReadonlyArray<TenderLike>,
    grandTotalPiasters: number,
  ): number {
    const sum = tenders.reduce((acc, t) => acc + t.amountPiasters, 0);
    return Math.max(0, sum - grandTotalPiasters);
  }
}

/**
 * OrderStatusService determines status transitions for an Order aggregate.
 */
export class OrderStatusService {
  /** Returns true if the order can be voided (completed, same session). */
  public static canVoid(order: Order, currentShiftSessionId: string | null): boolean {
    return order.status === 'completed' && order.shiftSessionId === currentShiftSessionId;
  }

  /** Returns true if a return can be processed against the order. */
  public static canReturn(order: Order): boolean {
    return order.status === 'completed' || order.status === 'partially_returned';
  }
}

/**
 * IdempotencyService guards against duplicate sales submission. If an order
 * already exists for the same (companyId, clientTxnId) pair, the existing
 * order must be returned instead of creating a duplicate (BR-SAL-001).
 */
export class IdempotencyService {
  public static assertUnique(existing: Order | null, clientTxnId: string): void {
    if (existing) {
      throw new Error(
        `An order with clientTxnId "${clientTxnId}" already exists (id: ${existing.id}). Duplicate submission rejected.`,
      );
    }
  }

  /** Returns true when the provided order is the existing idempotent match. */
  public static isDuplicate(existing: Order | null): existing is Order {
    return existing !== null;
  }
}

/**
 * ExpiredBatchGuard prevents sale completion when any line references a batch
 * that has already expired (BR-INV-008). Expiry is compared in UTC.
 */
export class ExpiredBatchGuard {
  public static isExpired(expiryDate: string | null | undefined, now: Date = new Date()): boolean {
    if (!expiryDate) return false;
    return new Date(expiryDate).getTime() <= now.getTime();
  }

  public static assertNotExpired(expiryDate: string | null | undefined, now: Date = new Date()): void {
    if (ExpiredBatchGuard.isExpired(expiryDate, now)) {
      throw new Error(`Cannot sell from an expired batch (BR-INV-008). expiry=${expiryDate}`);
    }
  }
}

export interface ReturnableLine {
  id: string;
  quantity: number;
  unitPricePiasters: number;
  discountAmountPiasters: number;
  taxAmountPiasters: number;
}

export interface PriorReturnLine {
  originalOrderLineId: string;
  quantity: number;
  status: ReturnStatus;
}

/**
 * ReturnIntegrityPolicy derives what may still be refunded from the sale itself.
 *
 * A refund amount is never taken from the request: it is the money the customer
 * actually paid for the units coming back, and the units still available to come
 * back are what was sold minus what is already on a return that has not been
 * rejected. Without this a cashier can refund a 500 item for 10,000, or return
 * the same shirt every day of the week.
 */
export class ReturnIntegrityPolicy {
  /** What the customer paid for one order line, tax and discount included. */
  public static lineTotalPiasters(line: ReturnableLine): number {
    return (
      line.unitPricePiasters * line.quantity -
      line.discountAmountPiasters +
      line.taxAmountPiasters
    );
  }

  /**
   * Quantity already committed to a return that is approved or still awaiting
   * approval. A rejected return frees its quantity again.
   */
  public static alreadyReturnedQuantity(
    orderLineId: string,
    priorReturns: ReadonlyArray<PriorReturnLine>,
  ): number {
    return priorReturns
      .filter((r) => r.status !== 'rejected' && r.originalOrderLineId === orderLineId)
      .reduce((sum, r) => sum + r.quantity, 0);
  }

  /** How many units of this line may still come back. */
  public static refundableQuantity(
    line: ReturnableLine,
    priorReturns: ReadonlyArray<PriorReturnLine>,
  ): number {
    return Math.max(
      0,
      line.quantity - ReturnIntegrityPolicy.alreadyReturnedQuantity(line.id, priorReturns),
    );
  }

  /**
   * The refund for `quantity` units of a line. A full line refunds its exact
   * total; a partial refund rounds to the piaster, so the parts of a line can
   * never add up to more than the whole.
   */
  public static refundForQuantity(line: ReturnableLine, quantity: number): number {
    if (quantity <= 0) return 0;
    if (quantity >= line.quantity) return ReturnIntegrityPolicy.lineTotalPiasters(line);
    return Math.round((ReturnIntegrityPolicy.lineTotalPiasters(line) * quantity) / line.quantity);
  }

  /**
   * A refund goes back the way the money came in, or as store credit. Paying a
   * card sale out of the cash drawer is how a cashier's drawer ends up short for
   * money that never left it.
   */
  public static assertRefundMethod(method: RefundMethod, originalTenders: ReadonlyArray<TenderType>): void {
    if (method === 'store_credit') return;
    if (originalTenders.includes(method)) return;
    throw new Error(
      `Refund method "${method}" was not used to pay for this sale (paid by ${originalTenders.join(', ') || 'nothing recorded'}); refund the original tender or issue store credit`,
    );
  }
}

/**
 * ReturnApprovalPolicy decides whether a return requires manager approval or can
 * be auto-approved, based on the company-configured refund threshold (BR-SAL-005).
 */
export class ReturnApprovalPolicy {
  public static requiresApproval(
    refundTotalPiasters: number,
    thresholdPiasters: number,
  ): boolean {
    return refundTotalPiasters > thresholdPiasters;
  }

  public static decide(
    refundTotalPiasters: number,
    thresholdPiasters: number,
  ): 'auto_approve' | 'requires_approval' {
    return ReturnApprovalPolicy.requiresApproval(refundTotalPiasters, thresholdPiasters)
      ? 'requires_approval'
      : 'auto_approve';
  }
}

/**
 * VoidPolicy enforces the same-shift-session restriction for voiding (BR-SAL-006).
 */
export class VoidPolicy {
  public static assertSameSession(
    orderShiftSessionId: string | null,
    currentShiftSessionId: string | null,
  ): void {
    if (orderShiftSessionId !== currentShiftSessionId) {
      throw new Error(
        'Void is only permitted during the same shift session that created the order (BR-SAL-006)',
      );
    }
  }
}

/**
 * LoyaltyReversalService produces the command that reverses loyalty points
 * earned on the original sale when a return is approved (BR-SAL-007).
 */
export class LoyaltyReversalService {
  public static buildReversalCommand(params: {
    returnId: string;
    customerId: string | null;
    originalOrderId: string;
    pointsToReverse: number;
  }): ReverseLoyaltyPointsCommand {
    return new ReverseLoyaltyPointsCommand({
      returnId: params.returnId,
      customerId: params.customerId,
      originalOrderId: params.originalOrderId,
      pointsToReverse: params.pointsToReverse,
    });
  }
}

export * from './sale-totals';
