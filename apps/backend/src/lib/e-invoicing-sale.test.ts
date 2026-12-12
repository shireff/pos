/**
 * The sale hook, tested for the case that actually happens: ZATCA is not
 * reachable, or not configured, and the sale must still complete.
 *
 * The till has already taken the money and moved the stock by the time this runs.
 * Anything that throws here would turn a successful sale into an error the cashier
 * has to explain, so the hook swallows every failure and the sale path carries on.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Order } from '@packages/domain-sales';
import { setEInvoicingDepsForTests } from './e-invoicing-deps';
import { invoiceLinesFromOrder, recordInvoiceForOrder } from './e-invoicing-sale';

function order(): Order {
  return Order.complete({
    companyId: 'c1',
    branchId: 'b1',
    cashierId: 'k1',
    customerId: null,
    clientTxnId: 'txn-1',
    shiftSessionId: null,
    subtotalPiasters: 10000,
    discountTotalPiasters: 0,
    taxTotalPiasters: 1500,
    grandTotalPiasters: 11500,
    lines: [
      {
        productVariantId: 'v1',
        batchId: null,
        quantity: 2,
        unitPricePiasters: 5000,
        discountAmountPiasters: 0,
        taxAmountPiasters: 1500,
        costSnapshotPiasters: 3000,
        productName: 'Arabic coffee 250g',
        sku: 'COF-250',
      },
    ],
    payments: [{ tenderType: 'cash', amountPiasters: 11500, providerReference: null }],
  });
}

afterEach(() => setEInvoicingDepsForTests(null));

describe('recording the invoice for a sale', () => {
  it('reports the reason and does not throw when the branch is not onboarded', async () => {
    setEInvoicingDepsForTests({
      recordInvoice: {
        execute: async () => ({ recorded: false, reason: 'This branch has not finished onboarding (csr-generated).' }),
      },
    } as never);

    const outcome = await recordInvoiceForOrder({ companyId: 'c1', order: order() });
    expect(outcome.recorded).toBe(false);
    expect(outcome.reason).toMatch(/onboarding/);
  });

  it('survives the recording itself failing', async () => {
    setEInvoicingDepsForTests({
      recordInvoice: {
        execute: async () => {
          throw new Error('getaddrinfo ENOTFOUND gw-fatoora.zatca.gov.sa');
        },
      },
    } as never);

    const outcome = await recordInvoiceForOrder({ companyId: 'c1', order: order() });
    expect(outcome.recorded).toBe(false);
    expect(outcome.reason).toContain('ENOTFOUND');
  });

  it('survives the dependencies being unavailable entirely', async () => {
    setEInvoicingDepsForTests({} as never);
    const outcome = await recordInvoiceForOrder({ companyId: 'c1', order: order() });
    expect(outcome.recorded).toBe(false);
  });
});

describe('the invoice lines a sale produces', () => {
  it('names the item as it was sold, not as the catalogue names it today', () => {
    const lines = invoiceLinesFromOrder(order());
    expect(lines[0].name).toBe('Arabic coffee 250g');
    expect(lines[0].quantity).toBe(2);
    expect(lines[0].lineExtensionHalalas).toBe(10000);
    expect(lines[0].vatHalalas).toBe(1500);
  });

  it('derives the VAT rate from the tax the sale actually charged', () => {
    const lines = invoiceLinesFromOrder(order());
    expect(lines[0].vatRate).toBe(15);
    expect(lines[0].taxCategory).toBe('S');
  });

  it('treats a line with no tax as zero-rated rather than standard-rated at zero', () => {
    const untaxed = Order.complete({
      companyId: 'c1',
      branchId: 'b1',
      cashierId: 'k1',
      customerId: null,
      clientTxnId: 'txn-2',
      shiftSessionId: null,
      subtotalPiasters: 5000,
      discountTotalPiasters: 0,
      taxTotalPiasters: 0,
      grandTotalPiasters: 5000,
      lines: [
        {
          productVariantId: 'v2',
          batchId: null,
          quantity: 1,
          unitPricePiasters: 5000,
          discountAmountPiasters: 0,
          taxAmountPiasters: 0,
          costSnapshotPiasters: 1000,
          productName: 'Bottled water',
        },
      ],
      payments: [{ tenderType: 'cash', amountPiasters: 5000, providerReference: null }],
    });
    const lines = invoiceLinesFromOrder(untaxed);
    expect(lines[0].vatRate).toBe(0);
    expect(lines[0].taxCategory).toBe('Z');
  });
});
