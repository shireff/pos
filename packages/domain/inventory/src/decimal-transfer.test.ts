import { describe, expect, it } from 'vitest';
import { StockTransfer } from './aggregates';
import { StockTransferLine } from './entities';

/**
 * A transfer of a weighed quantity between two branches.
 *
 * BR-INV-012 already says a receiving step may record a quantity different from
 * what was shipped, because stock is lost in transit. That discrepancy is only
 * meaningful if the quantities themselves can be 2.25 kg rather than 2.
 */
describe('a stock transfer of a weighed quantity', () => {
  it('requests, ships and receives 2.25 kg', () => {
    const line = StockTransferLine.create({
      transferId: 'transfer-1',
      productId: 'product-meat',
      variantId: null,
      batchId: null,
      quantityRequested: 2.25,
    });
    expect(line.quantityRequested).toBe(2.25);
    line.ship(2.25);
    line.receive(2.25);
    expect(line.quantityShipped).toBe(2.25);
    expect(line.quantityReceived).toBe(2.25);
    expect(line.discrepancy).toBe(0);
  });

  it('keeps a 0.25 kg shortfall as a discrepancy, not as a rounding difference', () => {
    const line = StockTransferLine.create({
      transferId: 'transfer-1',
      productId: 'product-meat',
      variantId: null,
      batchId: null,
      quantityRequested: 2.25,
    });
    line.ship(2.25);
    line.receive(2);
    expect(line.discrepancy).toBe(0.25);
  });

  it('refuses a fraction the system cannot store, and a ship of nothing', () => {
    const line = StockTransferLine.create({
      transferId: 'transfer-1',
      productId: 'product-meat',
      variantId: null,
      batchId: null,
      quantityRequested: 2.25,
    });
    expect(() => line.ship(0)).toThrow(/more than zero/);
    expect(() => line.ship(2.2501)).toThrow(/three decimal/);
    expect(() => line.receive(2.2501)).toThrow(/thousandth/);
    expect(() => line.ship(3)).toThrow(/exceeds requested/);
  });

  it('carries the decimal through the transfer aggregate', () => {
    const transfer = StockTransfer.create({
      companyId: 'company-1',
      fromWarehouseId: 'warehouse-main',
      toWarehouseId: 'warehouse-branch',
      requestedByUserId: 'user-1',
      notes: null,
    });
    transfer.addLine(
      StockTransferLine.create({
        transferId: transfer.id,
        productId: 'product-meat',
        variantId: null,
        batchId: null,
        quantityRequested: 2.25,
      }),
    );
    expect(transfer.lines[0]!.quantityRequested).toBe(2.25);
  });
});
