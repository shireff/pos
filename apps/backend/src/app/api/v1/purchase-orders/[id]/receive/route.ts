import { getCompanyId } from '../../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { ReceiveGoodsCommand } from '@packages/application-purchasing';
import { assertPurchasingPermission, getActorId } from '../../../../../../lib/purchasing-permissions';
import { handleApiError, ValidationError, NotFoundError } from '../../../../../../lib/errors';
import {
  MongoPurchaseOrderRepository,
  MongoGoodsReceiptRepository,
  MongoStockMovementEventRepository,
  MongoStockItemRepository,
  MongoBatchRepository,
} from '@packages/infrastructure-mongodb';
import { Batch } from '@packages/domain-inventory';
import { MongoProductRepository } from '../../../../../../lib/mongo-catalog-repository';
import { ReceiveGoodsSchema } from '../../purchases.schemas';
import { serializePurchaseOrder } from '../../serialize';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertPurchasingPermission(request, 'purchasing.po.receive');

    const { id } = await context.params;
    const companyId = getCompanyId(request);

    const body: unknown = await request.json();
    const parsed = ReceiveGoodsSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }

    const poRepo = new MongoPurchaseOrderRepository();
    const po = await poRepo.findById(id, companyId);
    if (!po) throw new NotFoundError('PurchaseOrder', id);

    const productRepo = new MongoProductRepository();
    const batchRepo = new MongoBatchRepository();

    // Whether an item is sold in lots, asked of the product rather than the caller.
    const batchTracking = {
      requiresBatchTracking: async (companyId: string, productId: string): Promise<boolean> => {
        const product = await productRepo.findById(productId, companyId);
        return product?.requiresBatchTracking ?? false;
      },
    };

    /**
     * The lot a delivery belongs to.
     *
     * A lot number is unique per company, so a second delivery of the same lot adds
     * to what is left of it rather than creating a second row the expiry report
     * would count twice. A lot that already sits in another warehouse is refused:
     * adding to it would move stock between branches without a transfer.
     */
    const batchRecorder = {
      recordReceipt: async (input: {
        companyId: string;
        productId: string;
        variantId: string | null;
        warehouseId: string;
        batchNumber: string;
        expiryDate: string;
        manufacturingDate?: string | null;
        quantity: number;
        costPricePiasters: number;
      }): Promise<{ batchId: string }> => {
        const existing = await batchRepo.findByNumber(input.companyId, input.batchNumber);
        if (existing) {
          if (existing.warehouseId !== input.warehouseId) {
            throw new ValidationError(
              `batchNumber: lot ${input.batchNumber} is already in another warehouse; receive it there, or transfer it`,
            );
          }
          const topped = Batch.reconstitute({
            id: existing.id,
            companyId: existing.companyId,
            productId: existing.productId,
            variantId: existing.variantId,
            warehouseId: existing.warehouseId,
            batchNumber: existing.batchNumber,
            expiryDate: input.expiryDate || existing.expiryDate,
            manufacturingDate: input.manufacturingDate ?? existing.manufacturingDate,
            costPrice: input.costPricePiasters,
            quantityRemaining: existing.quantityRemaining + input.quantity,
            isDeleted: false,
          });
          await batchRepo.save(topped);
          return { batchId: existing.id };
        }

        const batch = Batch.create({
          companyId: input.companyId,
          productId: input.productId,
          variantId: input.variantId,
          warehouseId: input.warehouseId,
          batchNumber: input.batchNumber,
          expiryDate: input.expiryDate,
          manufacturingDate: input.manufacturingDate ?? null,
          costPrice: input.costPricePiasters,
          quantityRemaining: input.quantity,
        });
        await batchRepo.save(batch);
        return { batchId: batch.id };
      },
    };

    // The refusal a client can act on: named field, and what to do about it.
    for (const line of parsed.data.lines) {
      const poLine = po.lines.find((l) => l.id === line.lineId);
      if (!poLine) continue;
      const tracked = await batchTracking.requiresBatchTracking(companyId, poLine.productId);
      if (tracked && (!line.batchNumber?.trim() || !line.expiryDate)) {
        throw new ValidationError(
          `batchNumber, expiryDate: this item is batch-tracked, so every line that receives it must name the lot and when it expires`,
        );
      }
    }

    const command = new ReceiveGoodsCommand(
      poRepo,
      new MongoGoodsReceiptRepository(),
      new MongoStockMovementEventRepository(),
      new MongoStockItemRepository(),
      batchTracking,
      batchRecorder,
    );

    const result = await command.execute({
      poId: id,
      companyId,
      receivedByUserId: parsed.data.receivedByUserId ?? getActorId(request),
      notes: parsed.data.notes ?? null,
      lines: parsed.data.lines.map((l) => ({
        lineId: l.lineId,
        warehouseId: l.warehouseId,
        receivedQuantity: l.receivedQuantity,
        discrepancyType: l.discrepancyType ?? null,
        discrepancyNotes: l.discrepancyNotes ?? null,
        batchNumber: l.batchNumber ?? null,
        expiryDate: l.expiryDate ?? null,
        manufacturingDate: l.manufacturingDate ?? null,
      })),
    });

    return NextResponse.json({
      success: true,
      data: {
        purchaseOrder: serializePurchaseOrder(result.purchaseOrder),
        goodsReceiptId: result.goodsReceipt.id,
        discrepancies: result.goodsReceipt.discrepancies.map((d) => ({
          type: d.type,
          expectedQuantity: d.expectedQuantity,
          actualQuantity: d.actualQuantity,
          notes: d.notes,
        })),
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
