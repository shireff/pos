import { Db } from 'mongodb';
import { Order, OrderLine, Payment, Return } from '@packages/domain-sales';
import { getMongoDb } from '../src/mongo-connection';
import { OrderRepository, OrderFilter } from '@packages/application-sales';

export class MongoOrderRepository implements OrderRepository {
  private collection() {
    return getMongoDb().then((db) => db.collection<any>('orders'));
  }

  async findById(id: string, companyId: string): Promise<Order | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('orders').findOne({ _id: id, company_id: companyId });
    if (!doc) return null;
    return this.reconstituteWithRelations(db, doc);
  }

  async findByClientTxnId(clientTxnId: string, companyId: string): Promise<Order | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<any>('orders')
      .findOne({ client_txn_id: clientTxnId, company_id: companyId });
    if (!doc) return null;
    return this.reconstituteWithRelations(db, doc);
  }

  async findByCompany(companyId: string, filter?: OrderFilter): Promise<Order[]> {
    const db = await getMongoDb();
    const query: Record<string, unknown> = { company_id: companyId };
    if (filter?.branchId) query.branch_id = filter.branchId;
    if (filter?.cashierId) query.cashier_id = filter.cashierId;
    if (filter?.status) query.status = filter.status;
    if (filter?.dateFrom || filter?.dateTo) {
      query.created_at = {};
      if (filter.dateFrom) (query.created_at as any).$gte = new Date(filter.dateFrom);
      if (filter.dateTo) (query.created_at as any).$lte = new Date(filter.dateTo);
    }
    const docs = await db.collection<any>('orders').find(query).sort({ created_at: -1 }).toArray();
    const orders: Order[] = [];
    for (const doc of docs) {
      orders.push(await this.reconstituteWithRelations(db, doc));
    }
    return orders;
  }

  async findByShiftSession(shiftSessionId: string): Promise<Order[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<any>('orders')
      .find({ shift_session_id: shiftSessionId })
      .sort({ created_at: -1 })
      .toArray();
    const orders: Order[] = [];
    for (const doc of docs) {
      orders.push(await this.reconstituteWithRelations(db, doc));
    }
    return orders;
  }

  private async reconstituteWithRelations(db: Db, doc: any): Promise<Order> {
    const lineDocs = await db.collection<any>('order_lines').find({ order_id: doc._id }).toArray();
    const paymentDocs = await db.collection<any>('payments').find({ order_id: doc._id }).toArray();
    const returnDocs = await db
      .collection<any>('returns')
      .find({ original_order_id: doc._id })
      .toArray();

    const lines = lineDocs.map((l) =>
      OrderLine.reconstitute({
        id: l._id.toString(),
        orderId: l.order_id.toString(),
        productVariantId: l.product_variant_id,
        batchId: l.batch_id ?? null,
        quantity: l.quantity,
        unitPricePiasters: l.unit_price_piasters,
        discountAmountPiasters: l.discount_amount_piasters ?? 0,
        taxAmountPiasters: l.tax_amount_piasters ?? 0,
        costSnapshotPiasters: l.cost_snapshot_piasters ?? 0,
        // Absent on rows written before the snapshot existed; the entity falls
        // back to the variant id for those rather than inventing a name.
        productName: l.product_name ?? undefined,
        sku: l.sku ?? null,
        // How the line was taxed. Left out here, an exempt or zero-rated line
        // read back as standard with no provision behind it, and a reprinted
        // invoice told the customer a different tax story from the original.
        taxTreatment: l.tax_treatment ?? 'standard',
        taxExemptionCode: l.tax_exemption_code ?? null,
      }),
    );
    const payments = paymentDocs.map((p) =>
      Payment.reconstitute({
        id: p._id.toString(),
        orderId: p.order_id.toString(),
        tenderType: p.tender_type,
        amountPiasters: p.amount_piasters,
        providerReference: p.provider_reference ?? null,
      }),
    );
    const returns = returnDocs.map((r) => this.mapReturn(db, r));

    return Order.reconstitute(
      {
        id: doc._id.toString(),
        companyId: doc.company_id,
        branchId: doc.branch_id,
        cashierId: doc.cashier_id,
        customerId: doc.customer_id ?? null,
        clientTxnId: doc.client_txn_id,
        shiftSessionId: doc.shift_session_id ?? null,
        status: doc.status,
        subtotalPiasters: doc.subtotal ?? 0,
        discountTotalPiasters: doc.discount_total ?? 0,
        taxTotalPiasters: doc.tax_total ?? 0,
        grandTotalPiasters: doc.grand_total ?? 0,
        tenderedPiasters: doc.tendered_piasters ?? doc.grand_total ?? 0,
        changePiasters: doc.change_piasters ?? 0,
        createdAt: doc.created_at?.toISOString() || new Date().toISOString(),
        updatedAt: doc.updated_at?.toISOString() || new Date().toISOString(),
        invoiceNumber: doc.invoice_number ?? null,
        cashierName: doc.cashier_name ?? null,
        customerName: doc.customer_name ?? null,
        invoiceKind: doc.invoice_kind ?? 'simplified',
        buyer: doc.buyer ?? null,
        tableId: doc.table_id ?? null,
        tableName: doc.table_name ?? null,
      },
      // The line is handed on whole. Listing its fields by hand is how the
      // invoice lost the item's name: productName, sku and the tax treatment
      // were left out here, so every read fell back to the variant id and a
      // customer was handed a document with a ULID where the goods should be.
      lines.map((l) => ({
        id: l.id,
        orderId: l.orderId,
        productVariantId: l.productVariantId,
        batchId: l.batchId,
        quantity: l.quantity,
        unitPricePiasters: l.unitPricePiasters,
        discountAmountPiasters: l.discountAmountPiasters,
        taxAmountPiasters: l.taxAmountPiasters,
        costSnapshotPiasters: l.costSnapshotPiasters,
        productName: l.productName,
        sku: l.sku,
        taxTreatment: l.taxTreatment,
        taxExemptionCode: l.taxExemptionCode,
      })),
      payments.map((p) => ({
        id: p.id,
        orderId: p.orderId,
        tenderType: p.tenderType,
        amountPiasters: p.amountPiasters,
        providerReference: p.providerReference,
      })),
      returns.map((r) => ({
        id: r.id,
        companyId: r.companyId,
        originalOrderId: r.originalOrderId,
        returnedByUserId: r.returnedByUserId,
        approvedByUserId: r.approvedByUserId,
        reason: r.reason,
        refundMethod: r.refundMethod,
        status: r.status,
        refundAmountPiasters: r.refundAmountPiasters,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        lines: r.lines.map((rl) => ({
          id: rl.id,
          returnId: rl.returnId,
          originalOrderLineId: rl.originalOrderLineId,
          productVariantId: rl.productVariantId,
          batchId: rl.batchId,
          quantity: rl.quantity,
          refundAmountPiasters: rl.refundAmountPiasters,
        })),
      })),
    );
  }

  private mapReturn(_db: Db, r: any): Return {
    return Return.reconstitute({
      id: r._id.toString(),
      companyId: r.company_id,
      originalOrderId: r.original_order_id,
      returnedByUserId: r.returned_by_user_id,
      approvedByUserId: r.approved_by_user_id ?? null,
      reason: r.reason,
      refundMethod: r.refund_method,
      status: r.status,
      refundAmountPiasters: r.refund_amount_piasters,
      createdAt: r.created_at?.toISOString() || new Date().toISOString(),
      updatedAt: r.updated_at?.toISOString() || new Date().toISOString(),
      lines: [],
    });
  }

  async save(order: Order): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    const snap = order as any;
    // The 007_sales_schema validators type the optional references as strings,
    // so an absent customer, shift, batch or provider reference is omitted
    // rather than written as null. Writing null made the first sale on a fresh
    // install fail with "Document failed validation".
    const orderSet: Record<string, unknown> = {
      company_id: snap.companyId,
      branch_id: snap.branchId,
      cashier_id: snap.cashierId,
      client_txn_id: snap.clientTxnId,
      status: snap.status,
      subtotal: snap.subtotalPiasters,
      discount_total: snap.discountTotalPiasters,
      tax_total: snap.taxTotalPiasters,
      grand_total: snap.grandTotalPiasters,
      tendered_piasters: snap.tenderedPiasters,
      change_piasters: snap.changePiasters,
      updated_at: now,
    };
    // The number the customer reads, from the shop's series.
    if (snap.invoiceNumber) orderSet.invoice_number = snap.invoiceNumber;
    // What the sale was issued as, and the buyer as they stood at issue. Written
    // with the order so a reprint or a credit note reads the same facts.
    orderSet.invoice_kind = snap.invoiceKind;
    if (snap.buyer) orderSet.buyer = snap.buyer;
    if (snap.customerId) orderSet.customer_id = snap.customerId;
    if (snap.cashierName) orderSet.cashier_name = snap.cashierName;
    if (snap.customerName) orderSet.customer_name = snap.customerName;
    // The table the guests sat at, on a shop that sells at tables. Copied with
    // its name for the same reason the customer's is: a reprint has to say the
    // table the bill was for, not what the floor plan says today.
    if (snap.tableId) orderSet.table_id = snap.tableId;
    if (snap.tableName) orderSet.table_name = snap.tableName;
    if (snap.shiftSessionId) orderSet.shift_session_id = snap.shiftSessionId;
    await db.collection<any>('orders').updateOne(
      { _id: snap.id },
      { $set: orderSet, $setOnInsert: { created_at: now } },
      { upsert: true },
    );

    for (const line of snap.lines as OrderLine[]) {
      await db.collection<any>('order_lines').updateOne(
        { _id: line.id },
        {
          $set: {
            order_id: line.orderId,
            product_variant_id: line.productVariantId,
            quantity: line.quantity,
            unit_price_piasters: line.unitPricePiasters,
            discount_amount_piasters: line.discountAmountPiasters,
            tax_amount_piasters: line.taxAmountPiasters,
            cost_snapshot_piasters: line.costSnapshotPiasters,
            product_name: line.productName,
            sku: line.sku,
            // The treatment the sale applied, written with the line: without it
            // an exempt line is stored as a standard one and the provision that
            // excused it is lost the moment the sale is read back.
            tax_treatment: line.taxTreatment,
            tax_exemption_code: line.taxExemptionCode,
            updated_at: now,
          },
          $setOnInsert: { created_at: now },
        },
        { upsert: true },
      );
      if (line.batchId) {
        await db
          .collection<any>('order_lines')
          .updateOne({ _id: line.id }, { $set: { batch_id: line.batchId } });
      }
    }

    for (const payment of snap.payments as Payment[]) {
      await db.collection<any>('payments').updateOne(
        { _id: payment.id },
        {
          $set: {
            order_id: payment.orderId,
            company_id: snap.companyId,
            tender_type: payment.tenderType,
            amount_piasters: payment.amountPiasters,
            created_at: now,
          },
        },
        { upsert: true },
      );
      if (payment.providerReference) {
        await db
          .collection<any>('payments')
          .updateOne({ _id: payment.id }, { $set: { provider_reference: payment.providerReference } });
      }
    }
  }
}

/**
 * The shop's invoice numbers, from one counter per company and branch.
 *
 * `findOneAndUpdate` with `$inc` takes the number in a single atomic operation, so
 * two tills completing a sale at the same moment cannot take the same one. The
 * counter is separate from the ZATCA invoice counter, which numbers the fiscal
 * submission rather than the paper the customer is handed.
 */
export class MongoInvoiceNumberAllocator {
  public async next(input: { companyId: string; branchId: string; at: Date }): Promise<string> {
    const db = await getMongoDb();
    const key = `${input.companyId}:invoice:${input.branchId}`;
    const result = await db
      .collection<any>('counters')
      .findOneAndUpdate(
        { _id: key },
        { $inc: { seq: 1 }, $setOnInsert: { company_id: input.companyId, created_at: input.at } },
        { upsert: true, returnDocument: 'after' },
      );
    const seq = (result.value?.seq ?? result.seq ?? 1) as number;
    return `INV-${String(seq).padStart(6, '0')}`;
  }
}
