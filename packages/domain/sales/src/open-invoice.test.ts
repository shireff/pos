import { describe, it, expect } from 'vitest';
import {
  addLine,
  addPayment,
  clearCustomer,
  createOpenInvoice,
  holdsWork,
  invoicesWithWork,
  reconstituteOpenInvoice,
  removeLine,
  removePayment,
  setCustomer,
  setLineDiscount,
  setLineQuantity,
  setPaymentAmount,
  summarize,
  totalsOf,
  type OpenInvoice,
} from './aggregates/open-invoice';

const NOW = '2026-12-12T12:00:00.000Z';

function invoice(): OpenInvoice {
  return createOpenInvoice({
    branchId: 'branch-1',
    cashierId: 'cashier-1',
    companyId: 'company-1',
    shiftSessionId: 'shift-1',
    now: NOW,
    id: 'invoice-1',
  });
}

function withLine(invoiceIn: OpenInvoice, price = 15000, quantity = 1): OpenInvoice {
  return addLine(
    invoiceIn,
    { productVariantId: 'v1', productId: 'p1', name: 'Tea', unitPricePiasters: price, quantity, key: 'l1' },
    NOW,
  );
}

describe('an open invoice', () => {
  it('is not a sale, and carries nothing a fiscal document needs', () => {
    const open = invoice();
    expect(open.lines).toEqual([]);
    expect(open.payments).toEqual([]);
    // No number from the shop series and no tax figure: both belong to the sale
    // that completion creates, never to the cart that precedes it.
    expect(Object.keys(open)).not.toContain('invoiceNumber');
    expect(Object.keys(open)).not.toContain('taxTotalPiasters');
    expect(open.branchId).toBe('branch-1');
    expect(open.cashierId).toBe('cashier-1');
  });

  it('cannot exist without the branch and the cashier it belongs to', () => {
    expect(() => createOpenInvoice({ branchId: '  ', cashierId: 'cashier-1' })).toThrow(/branch/);
    expect(() => createOpenInvoice({ branchId: 'branch-1', cashierId: '' })).toThrow(/cashier/);
  });

  it('holds one line of quantity two when the same variant is scanned twice', () => {
    const open = withLine(withLine(invoice()));
    expect(open.lines).toHaveLength(1);
    expect(open.lines[0].quantity).toBe(2);
    expect(totalsOf(open).quantityCount).toBe(2);
    expect(totalsOf(open).subtotalPiasters).toBe(30000);
  });

  it('adds up the way the printed document reads it', () => {
    const open = setLineDiscount(withLine(invoice(), 15000, 2), 'l1', 2000, NOW);
    const totals = totalsOf(open);
    expect(totals.subtotalPiasters).toBe(30000);
    expect(totals.discountPiasters).toBe(2000);
    expect(totals.grandTotalPiasters).toBe(28000);
    expect(totals.lineCount).toBe(1);
  });

  it('treats the change on a 200 note for a 150 sale as change, not revenue', () => {
    const open = addPayment(withLine(invoice(), 15000), { tenderType: 'cash', amountPiasters: 20000 }, NOW);
    const totals = totalsOf(open);
    // The drawer gains 150. The 50 goes back to the customer and is not a line,
    // an income or a ledger entry of its own.
    expect(totals.grandTotalPiasters).toBe(15000);
    expect(totals.paidPiasters).toBe(20000);
    expect(totals.changePiasters).toBe(5000);
    expect(totals.duePiasters).toBe(0);
  });

  it('never lets a discount turn a line, or the invoice, negative', () => {
    const open = setLineDiscount(withLine(invoice(), 5000, 1), 'l1', 90000, NOW);
    expect(open.lines[0].discountPiasters).toBe(5000);
    expect(totalsOf(open).grandTotalPiasters).toBe(0);
    expect(totalsOf(setLineDiscount(open, 'l1', -100, NOW)).discountPiasters).toBe(0);
  });

  it('keeps a quantity at one and removes the line instead', () => {
    const open = withLine(invoice());
    expect(setLineQuantity(open, 'l1', 0, NOW).lines[0].quantity).toBe(1);
    expect(setLineQuantity(open, 'l1', -4, NOW).lines[0].quantity).toBe(1);
    expect(removeLine(open, 'l1', NOW).lines).toHaveLength(0);
  });

  it('survives the cashier clearing a payment or the customer', () => {
    const open = setCustomer(
      addPayment(withLine(invoice()), { tenderType: 'card', amountPiasters: 5000 }, NOW),
      { id: 'c1', name: 'Mona' },
      NOW,
    );
    expect(setPaymentAmount(open, 0, 7500, NOW).payments[0].amountPiasters).toBe(7500);
    const emptied = clearCustomer(removePayment(open, 0, NOW), NOW);
    expect(emptied.payments).toEqual([]);
    expect(emptied.customerId).toBeNull();
    expect(emptied.customerName).toBeNull();
  });

  it('leaves the previous invoice untouched when it changes', () => {
    const open = withLine(invoice());
    const changed = addLine(
      open,
      { productVariantId: 'v2', productId: 'p2', name: 'Coffee', unitPricePiasters: 20000 },
      NOW,
    );
    expect(open.lines).toHaveLength(1);
    expect(changed.lines).toHaveLength(2);
    expect(open.updatedAt).toBe(NOW);
  });
});

describe('which invoices a person has to deal with', () => {
  it('does not count an invoice the cashier never touched', () => {
    expect(holdsWork(invoice())).toBe(false);
    expect(invoicesWithWork([invoice()])).toHaveLength(0);
  });

  it('counts one with a line, and one with only a customer on it', () => {
    expect(holdsWork(withLine(invoice()))).toBe(true);
    expect(holdsWork(setCustomer(invoice(), { id: 'c1', name: 'Mona' }, NOW))).toBe(true);
    expect(invoicesWithWork([invoice(), withLine(invoice())])).toHaveLength(1);
  });

  it('summarises what the cashier needs to choose between invoices', () => {
    const open = setCustomer(withLine(invoice(), 15000, 3), { id: 'c1', name: 'Mona' }, NOW);
    expect(summarize(open)).toEqual({
      id: 'invoice-1',
      startedAt: NOW,
      lineCount: 1,
      quantityCount: 3,
      totalPiasters: 45000,
      customerName: 'Mona',
      holdsWork: true,
    });
  });
});

describe('reading an invoice back from the device', () => {
  it('round-trips everything it holds', () => {
    const open = setCustomer(
      addPayment(withLine(invoice(), 15000, 2), { tenderType: 'cash', amountPiasters: 30000 }, NOW),
      { id: 'c1', name: 'Mona' },
      NOW,
    );
    expect(reconstituteOpenInvoice(JSON.parse(JSON.stringify(open)))).toEqual(open);
  });

  it('refuses what it cannot trust instead of half-restoring it', () => {
    expect(reconstituteOpenInvoice(null)).toBeNull();
    expect(reconstituteOpenInvoice('not an invoice')).toBeNull();
    expect(reconstituteOpenInvoice({})).toBeNull();
    expect(reconstituteOpenInvoice({ id: 'i', branchId: 'b', cashierId: 'c', startedAt: NOW })).toBeNull();
    expect(
      reconstituteOpenInvoice({ id: 'i', branchId: '', cashierId: 'c', startedAt: NOW, lines: [] }),
    ).toBeNull();
  });

  it('keeps the invoice and drops only the line it cannot read', () => {
    const open = withLine(invoice());
    const damaged = {
      ...open,
      lines: [...open.lines, { key: 'bad', productVariantId: 'v9', quantity: -2 }],
      payments: [{ tenderType: 'cash', amountPiasters: 150.5 }],
    };
    const restored = reconstituteOpenInvoice(damaged);
    expect(restored?.lines).toHaveLength(1);
    expect(restored?.payments).toEqual([]);
  });

  it('gives a missing updatedAt the start time rather than an empty string', () => {
    const restored = reconstituteOpenInvoice({
      id: 'i',
      branchId: 'b',
      cashierId: 'c',
      startedAt: NOW,
      lines: [],
    });
    expect(restored?.updatedAt).toBe(NOW);
  });
});
