import { describe, expect, it, vi } from 'vitest';
import { CreatePurchaseOrderSchema, ReceiveGoodsSchema } from './purchases.schemas';
import { ReceiveGoodsCommand } from '@packages/application-purchasing';
import { PurchaseOrder } from '@packages/domain-purchasing';
import { StockItem, type StockMovementEvent } from '@packages/domain-inventory';

/**
 * Drives a weighed delivery from the request body to the stock balance.
 *
 * The buying side had the same wall the selling side had: an integer quantity.
 * This walks the body a shop posts, the purchase order it creates, the goods
 * receipt that follows and the stock balance that results, so the proof is the
 * figures rather than the intent.
 */
describe('driving a weighed purchase', () => {
  it('orders 10.5 kg, receives 10.5 kg and leaves 10.5 kg of stock', async () => {
    // 1. The body the purchasing screen posts, through the real schema.
    const parsed = CreatePurchaseOrderSchema.safeParse({
      branchId: 'branch-1',
      supplierId: 'supplier-1',
      expectedDeliveryDate: '2026-12-20T00:00:00.000Z',
      lines: [
        { productId: 'product-meat', unitId: 'unit-kg', orderedQuantity: 10.5, unitPricePiasters: 4500 },
      ],
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    // 2. The purchase order the command creates.
    const po = PurchaseOrder.create({
      companyId: 'company-1',
      branchId: parsed.data.branchId,
      supplierId: parsed.data.supplierId,
      expectedDeliveryDate: parsed.data.expectedDeliveryDate,
      requestedByUserId: 'user-1',
    });
    for (const line of parsed.data.lines) {
      po.addLine(line.productId, line.variantId ?? null, line.unitId, line.orderedQuantity, line.unitPricePiasters);
    }
    po.submit(0);
    po.approve('manager-1');
    expect(po.lines[0]!.orderedQuantity).toBe(10.5);
    expect(po.totalAmountPiasters).toBe(47250);

    // 3. The receipt body, through the real schema.
    const receipt = ReceiveGoodsSchema.safeParse({
      receivedByUserId: 'receiver-1',
      lines: [{ lineId: po.lines[0]!.id, warehouseId: 'warehouse-main', receivedQuantity: 10.5 }],
    });
    expect(receipt.success).toBe(true);
    if (!receipt.success) return;

    // 4. The real command, writing the stock movement and the balance.
    const movementRepo = { append: vi.fn().mockResolvedValue(undefined) };
    const stockItemRepo = {
      findByWarehouseAndProduct: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockResolvedValue(undefined),
    };
    const command = new ReceiveGoodsCommand(
      { findById: vi.fn().mockResolvedValue(po), save: vi.fn() } as never,
      { save: vi.fn() } as never,
      movementRepo as never,
      stockItemRepo as never,
      // The item is not batch-tracked, so neither the reader nor the recorder is used.
      { requiresBatchTracking: vi.fn().mockResolvedValue(false) } as never,
      { record: vi.fn() } as never,
    );
    await command.execute({
      poId: po.id,
      companyId: 'company-1',
      receivedByUserId: 'receiver-1',
      lines: receipt.data.lines,
    });

    const movement = movementRepo.append.mock.calls[0]![0] as StockMovementEvent;
    expect(movement.eventType).toBe('PURCHASE_RECEIPT');
    expect(movement.quantity).toBe(10.5);

    const saved = stockItemRepo.save.mock.calls[0]![0] as StockItem;
    expect(saved.quantityOnHand).toBe(10.5);
    expect(po.lines[0]!.receivedQuantity).toBe(10.5);
    expect(po.lines[0]!.discrepancy).toBe(0);
  });

  it('refuses a receipt finer than a thousandth, naming the field', () => {
    const parsed = ReceiveGoodsSchema.safeParse({
      lines: [{ lineId: 'line-1', warehouseId: 'warehouse-main', receivedQuantity: 10.5001 }],
    });
    expect(parsed.success).toBe(false);
    const message = parsed.success ? '' : parsed.error.issues.map((i) => i.message).join(' ');
    expect(message).toMatch(/receivedQuantity/);
  });

  it('refuses an order quantity that is not a quantity, naming the field', () => {
    const parsed = CreatePurchaseOrderSchema.safeParse({
      branchId: 'branch-1',
      supplierId: 'supplier-1',
      expectedDeliveryDate: '2026-12-20T00:00:00.000Z',
      lines: [
        { productId: 'product-meat', unitId: 'unit-kg', orderedQuantity: 0.0001, unitPricePiasters: 4500 },
      ],
    });
    expect(parsed.success).toBe(false);
    const message = parsed.success ? '' : parsed.error.issues.map((i) => i.message).join(' ');
    expect(message).toMatch(/orderedQuantity/);
  });
});
