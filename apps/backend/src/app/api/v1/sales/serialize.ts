import { Order, Return } from '@packages/domain-sales';

export function serializeOrder(order: Order): Record<string, unknown> {
  return {
    id: order.id,
    companyId: order.companyId,
    branchId: order.branchId,
    cashierId: order.cashierId,
    cashierName: order.cashierName,
    customerId: order.customerId,
    customerName: order.customerName,
    clientTxnId: order.clientTxnId,
    shiftSessionId: order.shiftSessionId,
    status: order.status,
    // The number the customer reads. The till prints from the response it just
    // got, so the number has to be in it rather than fetched back from the order.
    invoiceNumber: order.invoiceNumber ?? null,
    // What the till prints from: a standard invoice names the buyer, and the
    // buyer block comes from the sale's own snapshot, not from the customer
    // record as it stands today.
    invoiceKind: order.invoiceKind,
    buyer: order.buyer,
    // The table the bill was for, when the shop sells at tables. The till prints
    // from this response, so the table has to be in it rather than fetched back.
    tableId: order.tableId,
    tableName: order.tableName,
    subtotalPiasters: order.subtotalPiasters,
    discountTotalPiasters: order.discountTotalPiasters,
    taxTotalPiasters: order.taxTotalPiasters,
    grandTotalPiasters: order.grandTotalPiasters,
    tenderedPiasters: order.tenderedPiasters,
    changePiasters: order.changePiasters,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    lines: order.lines.map((l) => ({
      id: l.id,
      productVariantId: l.productVariantId,
      // The name the sale recorded. A receipt, a return notice and a report all
      // have to print something a person recognises, and a variant id is not it.
      productName: l.productName,
      batchId: l.batchId,
      quantity: l.quantity,
      unitPricePiasters: l.unitPricePiasters,
      discountAmountPiasters: l.discountAmountPiasters,
      taxAmountPiasters: l.taxAmountPiasters,
      costSnapshotPiasters: l.costSnapshotPiasters,
      lineTotalPiasters: l.lineTotalPiasters,
    })),
    payments: order.payments.map((p) => ({
      id: p.id,
      tenderType: p.tenderType,
      amountPiasters: p.amountPiasters,
      providerReference: p.providerReference,
    })),
    returns: order.returns.map(serializeReturn),
  };
}

export function serializeReturn(ret: Return): Record<string, unknown> {
  return {
    id: ret.id,
    originalOrderId: ret.originalOrderId,
    returnedByUserId: ret.returnedByUserId,
    approvedByUserId: ret.approvedByUserId,
    reason: ret.reason,
    refundMethod: ret.refundMethod,
    status: ret.status,
    refundAmountPiasters: ret.refundAmountPiasters,
    createdAt: ret.createdAt,
    updatedAt: ret.updatedAt,
    lines: ret.lines.map((l) => ({
      id: l.id,
      originalOrderLineId: l.originalOrderLineId,
      productVariantId: l.productVariantId,
      productName: l.productName,
      batchId: l.batchId,
      quantity: l.quantity,
      refundAmountPiasters: l.refundAmountPiasters,
    })),
  };
}

export function serializeShift(session: {
  id: string;
  companyId: string;
  branchId: string;
  cashierId: string;
  openedAt: string;
  closedAt: string | null;
  openingCashPiasters: number;
  closingCashPiasters: number | null;
  status: string;
}): Record<string, unknown> {
  return {
    id: session.id,
    companyId: session.companyId,
    branchId: session.branchId,
    cashierId: session.cashierId,
    openedAt: session.openedAt,
    closedAt: session.closedAt,
    openingCashPiasters: session.openingCashPiasters,
    closingCashPiasters: session.closingCashPiasters,
    status: session.status,
  };
}
