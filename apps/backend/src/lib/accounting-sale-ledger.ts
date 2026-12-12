import { piastersForQuantity } from '@packages/shared-kernel';
import type { Order } from '@packages/domain-sales';
import type { OrderFilter, OrderRepository } from '@packages/application-sales';
import type { SaleLedgerPort, SalePostingResult, UndoPosting } from '@packages/application-accounting';
import type { SaleTenderType } from '@packages/domain-accounting';

/**
 * Maps a completed sale onto the ledger's own shape.
 *
 * The sale carries the tenders as they were taken (change included) and the cost
 * snapshot of every line, which is everything the posting needs. Nothing is
 * recomputed here: the totals are the sale's totals, so the book cannot disagree
 * with the receipt.
 */
export function saleToPosting(order: Order): Parameters<SaleLedgerPort['post']>[0] {
  const costTotalPiasters = order.lines.reduce(
    // Quantity is a decimal, so the cost of a weighed line is rounded by the
    // same rule as its price (BR-XCT-009): the ledger and the receipt agree.
    (sum, line) => sum + piastersForQuantity(line.quantity, line.costSnapshotPiasters),
    0,
  );
  return {
    companyId: order.companyId,
    branchId: order.branchId,
    orderId: order.id,
    clientTxnId: order.clientTxnId,
    invoiceNumber: order.invoiceNumber,
    occurredAt: order.createdAt,
    subtotalPiasters: order.subtotalPiasters,
    discountTotalPiasters: order.discountTotalPiasters,
    taxTotalPiasters: order.taxTotalPiasters,
    grandTotalPiasters: order.grandTotalPiasters,
    tenderedPiasters: order.tenderedPiasters,
    changePiasters: order.changePiasters,
    costTotalPiasters,
    tenders: order.payments.map((payment) => ({
      tenderType: payment.tenderType as SaleTenderType,
      amountPiasters: payment.amountPiasters,
    })),
    cashierId: order.cashierId,
  };
}

/**
 * The order repository that also posts the sale.
 *
 * The posting happens before the order is written, so a sale that exists in the
 * database always has its ledger entry: if the books refuse it, the sale fails and
 * the till says so, which is the only honest order of the two. The posting is
 * idempotent on the order id, so a retried save posts nothing new.
 *
 * Every sale path goes through this repository: the till, the quote conversion and
 * the benchmark. A sale cannot be written without passing here, which is what makes
 * "a sale without its ledger entry" impossible rather than merely unlikely.
 */
export class LedgerPostingOrderRepository implements OrderRepository {
  constructor(
    private readonly inner: OrderRepository,
    private readonly ledger: SaleLedgerPort,
    /** Undoes the posting when the order itself is refused. */
    private readonly undo?: UndoPosting,
  ) {}

  async findById(id: string, companyId: string): Promise<Order | null> {
    return this.inner.findById(id, companyId);
  }

  async findByClientTxnId(clientTxnId: string, companyId: string): Promise<Order | null> {
    return this.inner.findByClientTxnId(clientTxnId, companyId);
  }

  async findByCompany(companyId: string, filter?: OrderFilter): Promise<Order[]> {
    return this.inner.findByCompany(companyId, filter);
  }

  async findByShiftSession(shiftSessionId: string): Promise<Order[]> {
    return this.inner.findByShiftSession(shiftSessionId);
  }

  async save(order: Order): Promise<void> {
    // A voided or returned order is not a sale to post; the posting it already has
    // is reversed by the flow that voided it, not by a second sale entry.
    if (order.status === 'completed') {
      const result: SalePostingResult = await this.ledger.post(saleToPosting(order));
      if (result.posted) {
        this.onPosted?.(order, result);
      }
      try {
        await this.inner.save(order);
      } catch (error) {
        // The order was refused after the books had taken it. A ledger line must not
        // exist without its document, so the posting is undone before the refusal
        // reaches the caller: the book nets to zero and the contra says why.
        if (result.posted && result.entryId && this.undo) {
          try {
            await this.undo.execute({
              companyId: order.companyId,
              entryId: result.entryId,
              reason: `رفض حفظ الطلب ${order.id}`,
            });
          } catch (undoError) {
            // The posting stands and the order does not exist: say so loudly, because
            // the caller has to know the book needs attention, not just that the sale
            // failed.
            throw new Error(
              `The order was refused and its posting ${result.entryId} could not be undone: ${(undoError as Error).message}`,
            );
          }
        }
        throw error;
      }
      return;
    }
    await this.inner.save(order);
  }

  /** Test seam: lets a test read back what was posted without a database. */
  onPosted?: (order: Order, result: SalePostingResult) => void;
}
