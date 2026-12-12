import { ChartOfAccounts } from '@packages/domain-accounting';
import { PostLedgerEntry } from '@packages/application-accounting';
import {
  MongoAccountRepository,
  MongoDeliveryNoteRepository,
  MongoJournalEntryRepository,
  MongoStockItemRepository,
  MongoStockMovementEventRepository,
} from '@packages/infrastructure-mongodb';
import { StockMovementEvent } from '@packages/domain-inventory';
import type { DeliveryChartReader, DeliveryNoteCommit } from '@packages/application-sales';

/**
 * The shop's chart, read by role.
 *
 * A role is the contract: the account behind goods_delivered_not_invoiced can be
 * recoded or renamed by the owner and this keeps working, which is why nothing
 * here looks for code 118.
 */
export function deliveryChartReader(): DeliveryChartReader {
  const accounts = new MongoAccountRepository();
  return {
    chartFor: async (companyId) => ChartOfAccounts.of(await accounts.findByCompany(companyId)),
  };
}

/**
 * The one write a delivery makes: the entry, the movement and the note.
 *
 * The order is deliberate. The ledger goes first, then the stock, then the note.
 * If the stock write fails the books show goods delivered that the shelf still
 * holds, which an inventory count finds and 118 explains; the other order would
 * leave stock short with nothing in the books to say where it went. A standalone
 * mongod cannot run a multi-document transaction, so the order is the guarantee
 * and a failure is reported rather than hidden.
 */
export function deliveryNoteCommit(): DeliveryNoteCommit {
  const notes = new MongoDeliveryNoteRepository();
  const journal = new MongoJournalEntryRepository();
  const movements = new MongoStockMovementEventRepository();
  const stockItems = new MongoStockItemRepository();

  return {
    commit: async ({ note, movements: lines, journal: entry }) => {
      await new PostLedgerEntry(journal).execute({
        companyId: note.companyId,
        branchId: note.branchId,
        sourceType: entry.sourceType,
        sourceId: entry.sourceId,
        occurredAt: entry.occurredAt,
        memo: entry.memo,
        lines: [...entry.lines],
      });

      for (const line of lines) {
        const event = StockMovementEvent.record({
          companyId: note.companyId,
          warehouseId: note.warehouseId,
          productId: line.productId,
          variantId: line.productVariantId,
          batchId: null,
          eventType: 'DELIVERY_OUT',
          quantity: -line.quantity,
          referenceType: 'delivery_note',
          referenceId: note.id,
          occurredAt: entry.occurredAt,
        });
        await movements.append(event);

        const item = await stockItems.findByWarehouseAndProduct(
          note.warehouseId,
          line.productId,
          line.productVariantId,
          null,
        );
        if (item) {
          item.applyEvent(event);
          await stockItems.save(item);
        }
      }

      await notes.save(note);
    },
  };
}
