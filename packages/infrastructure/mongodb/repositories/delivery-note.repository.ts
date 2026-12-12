import { DeliveryNote, type DeliveryNoteLine, type DeliveryNoteStatus } from '@packages/domain-sales';
import type { DeliveryNoteRepository } from '@packages/application-sales';
import { getMongoDb } from '../src/mongo-connection';

/**
 * The delivery note on disk.
 *
 * The status and the cost are written as they stand: a note that has been issued
 * keeps the cost it posted, so the invoice cannot clear a different number from
 * 118 than the delivery put there.
 */
export class MongoDeliveryNoteRepository implements DeliveryNoteRepository {
  async findById(id: string, companyId: string): Promise<DeliveryNote | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('delivery_notes').findOne({ _id: id, company_id: companyId });
    return doc ? this.reconstitute(doc) : null;
  }

  async save(note: DeliveryNote): Promise<void> {
    const db = await getMongoDb();
    await db.collection<any>('delivery_notes').updateOne(
      { _id: note.id },
      {
        $set: {
          company_id: note.companyId,
          branch_id: note.branchId,
          warehouse_id: note.warehouseId,
          customer_id: note.customerId,
          note_number: note.noteNumber,
          lines: note.lines.map((line) => ({
            product_id: line.productId,
            product_variant_id: line.productVariantId,
            quantity: line.quantity,
            unit_price_piasters: line.unitPricePiasters,
          })),
          status: note.status,
          issued_at: note.issuedAt ? new Date(note.issuedAt) : null,
          cost_piasters: note.costPiasters,
          invoice_order_id: note.invoiceOrderId,
          cancelled_at: note.cancelledAt ? new Date(note.cancelledAt) : null,
        },
        $setOnInsert: { created_at: new Date(note.createdAt) },
      },
      { upsert: true },
    );
  }

  private reconstitute(doc: any): DeliveryNote {
    const lines: DeliveryNoteLine[] = (doc.lines ?? []).map((line: any) => ({
      productId: line.product_id,
      productVariantId: line.product_variant_id,
      quantity: line.quantity,
      unitPricePiasters: line.unit_price_piasters,
    }));
    return DeliveryNote.reconstitute({
      id: doc._id.toString(),
      companyId: doc.company_id,
      branchId: doc.branch_id,
      warehouseId: doc.warehouse_id,
      customerId: doc.customer_id,
      noteNumber: doc.note_number,
      lines,
      status: doc.status as DeliveryNoteStatus,
      issuedAt: doc.issued_at ? doc.issued_at.toISOString() : null,
      costPiasters: doc.cost_piasters ?? null,
      invoiceOrderId: doc.invoice_order_id ?? null,
      cancelledAt: doc.cancelled_at ? doc.cancelled_at.toISOString() : null,
      createdAt: doc.created_at?.toISOString() || new Date().toISOString(),
    });
  }
}
