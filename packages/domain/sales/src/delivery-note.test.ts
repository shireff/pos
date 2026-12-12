import { describe, it, expect } from 'vitest';
import { DeliveryNote, DeliveryNoteError } from './aggregates';

/**
 * A delivery note is the paper for goods that have left and are not invoiced.
 * The rules here are the ones a wholesaler would state without thinking about
 * software: the van goes once, the invoice is written once, and nothing is
 * cancelled after the customer has signed for it.
 */
function note() {
  return DeliveryNote.create({
    companyId: 'co',
    branchId: 'br-1',
    warehouseId: 'wh-1',
    customerId: 'cust-1',
    noteNumber: 'DN-2026-0001',
    lines: [
      { productId: 'p1', productVariantId: 'v1', quantity: 24, unitPricePiasters: 1500 },
      { productId: 'p2', productVariantId: 'v2', quantity: 6, unitPricePiasters: 4000 },
    ],
  });
}

describe('delivery note', () => {
  it('starts as a draft that has moved nothing', () => {
    const n = note();
    expect(n.status).toBe('draft');
    expect(n.issuedAt).toBeNull();
    expect(n.totalPiasters).toBe(24 * 1500 + 6 * 4000);
  });

  it('is issued once, and the second issue is refused', () => {
    const n = note();
    n.issue(60000, '2026-12-12T09:00:00.000Z');
    expect(n.costPiasters).toBe(60000);
    expect(n.status).toBe('issued');
    expect(n.issuedAt).toBe('2026-12-12T09:00:00.000Z');
    expect(() => n.issue(60000)).toThrow(DeliveryNoteError);
  });

  it('cannot be invoiced before the goods have left', () => {
    const n = note();
    expect(() => n.markInvoiced('order-1')).toThrow(/have not left/);
  });

  it('takes the invoice once, and names the sale that billed it', () => {
    const n = note();
    n.issue(60000, '2026-12-12T09:00:00.000Z');
    n.markInvoiced('order-1');
    expect(n.status).toBe('invoiced');
    expect(n.invoiceOrderId).toBe('order-1');
    expect(() => n.markInvoiced('order-2')).toThrow(/already invoiced/);
  });

  it('refuses a note with no lines, and a line that moves nothing', () => {
    expect(() =>
      DeliveryNote.create({
        companyId: 'co',
        branchId: 'br-1',
        warehouseId: 'wh-1',
        customerId: 'cust-1',
        noteNumber: 'DN-2',
        lines: [],
      }),
    ).toThrow(/moves nothing/);

    expect(() =>
      DeliveryNote.create({
        companyId: 'co',
        branchId: 'br-1',
        warehouseId: 'wh-1',
        customerId: 'cust-1',
        noteNumber: 'DN-3',
        lines: [{ productId: 'p1', productVariantId: 'v1', quantity: 0, unitPricePiasters: 100 }],
      }),
    ).toThrow(/not a positive number/);
  });

  it('cancels goods that never left, and refuses to cancel goods the customer took', () => {
    const draft = note();
    draft.cancel('2026-12-12T08:00:00.000Z');
    expect(draft.status).toBe('cancelled');
    expect(() => draft.issue(60000)).toThrow(/cancelled/);

    const taken = note();
    taken.issue(60000);
    taken.markInvoiced('order-9');
    expect(() => taken.cancel()).toThrow(/reverse the sale/);
  });
});
