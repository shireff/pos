/**
 * Drives a weighed sale through the real code and shows what comes out.
 *
 * Run: npx vitest run apps/backend/src/app/api/v1/sales/decimal-quantity.drive.test.ts
 *
 * It uses the request body the till posts (the real CreateSaleSchema), the real
 * sale command with its stock movement, the real stock movement report, and the
 * real receipt document and rasteriser, so the figures in the output are the
 * ones a shop would see rather than numbers typed into the script.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CreateSaleSchema } from './sales.schemas';
import { CreateSaleCommand } from '@packages/application-sales';
import { makeRepos } from '@packages/application-sales/src/sales.test-support';
import { StockMovementReport } from '@packages/application-reports';
import { buildReceiptDocument, formatQuantity, resolvePrintSettings } from '@packages/domain-printing';
import { StockItem } from '@packages/domain-inventory';
import { loadPrintFontNode } from '@packages/infrastructure-printing/src/fonts/load-node';
import { renderReceiptRaster } from '@packages/infrastructure-printing/src/render/escpos-raster';


describe('driving a weighed sale', () => {
  it('rings 1.25 kg and 12.48 litres through the schema, the sale, the stock, the report and the paper', async () => {
  const out = '/tmp/drive';
  mkdirSync(out, { recursive: true });
  
  // ── 1. The body the till posts, through the real schema ────────────────────
  const requestBody = {
    branchId: 'branch-cairo',
    clientTxnId: 'drive-txn-1',
    lines: [
      {
        productVariantId: 'variant-meat',
        productId: 'product-meat',
        quantity: 1.25,
        unitPricePiasters: 333,
        costSnapshotPiasters: 250,
      },
      {
        productVariantId: 'variant-fuel',
        productId: 'product-fuel',
        quantity: 12.48,
        unitPricePiasters: 1600,
        costSnapshotPiasters: 1400,
      },
    ],
    payments: [{ tenderType: 'cash', amountPiasters: 21000 }],
  };
  
  const parsed = CreateSaleSchema.safeParse(requestBody);
  if (!parsed.success) {
    console.error('the API refused the weighed sale:', parsed.error.issues);
    process.exit(1);
  }
  console.log('1. API schema accepted:', parsed.data.lines.map((l) => l.quantity).join(', '));
  
  // ── 2. The real sale command, with stock ───────────────────────────────────
  const repos = makeRepos({ stockOnHand: 100 });
  const command = new CreateSaleCommand(
    repos.orderRepo,
    repos.stockMovementRepo,
    repos.stockItemRepo,
    repos.batchRepo,
    repos.bundlePort,
    repos.loyaltyPort,
  );
  const { order } = await command.execute({
    companyId: 'company-1',
    branchId: parsed.data.branchId,
    cashierId: 'cashier-1',
    warehouseId: 'warehouse-1',
    clientTxnId: parsed.data.clientTxnId,
    lines: parsed.data.lines.map((l) => ({
      productVariantId: l.productVariantId,
      productId: l.productId,
      quantity: l.quantity,
      unitPricePiasters: l.unitPricePiasters,
      costSnapshotPiasters: l.costSnapshotPiasters,
    })),
    payments: parsed.data.payments.map((p) => ({ tenderType: p.tenderType, amountPiasters: p.amountPiasters })),
  });
  
  const movements = repos.appendedEvents as Array<{ productId: string; quantity: number; eventType: string }>;
  console.log(
    '2. sale recorded:',
    JSON.stringify({
      lines: order.lines.map((l) => ({
        product: l.productVariantId,
        quantity: l.quantity,
        unitPricePiasters: l.unitPricePiasters,
        lineTotalPiasters: l.lineTotalPiasters,
      })),
      subtotalPiasters: order.subtotalPiasters,
      grandTotalPiasters: order.grandTotalPiasters,
    }),
  );
  console.log('3. stock movements:', JSON.stringify(movements.map((m) => ({ p: m.productId, q: m.quantity, t: m.eventType }))));
  
  // ── 3. The stock item's balance, summed exactly ────────────────────────────
  const balance = StockItem.reconstitute({
    id: 'si-1',
    companyId: 'company-1',
    productId: 'product-meat',
    variantId: 'variant-meat',
    warehouseId: 'warehouse-1',
    batchId: null,
    quantityOnHand: 10,
    reservedQuantity: 0,
    reorderPoint: 0,
    reorderQuantity: 0,
    updatedFromSequence: 0,
  });
  for (const movement of movements.filter((m) => m.productId === 'product-meat')) {
    balance.applyEvent(movement as never);
  }
  console.log('4. stock on hand after selling 1.25 kg of 10 kg:', balance.quantityOnHand);
  
  // ── 4. The report that sums the movements ──────────────────────────────────
  const report = new StockMovementReport({
    findByCompanyWarehouseDateRange: async () =>
      movements.map((m) => ({
        productId: m.productId,
        eventType: m.eventType,
        quantity: m.quantity,
        createdAt: new Date().toISOString(),
      })),
  } as never);
  const reportOutput = await report.execute({
    companyId: 'company-1',
    warehouseId: 'warehouse-1',
    from: '2026-12-01',
    to: '2026-12-31',
  });
  console.log('5. stock movement report netFlow:', JSON.stringify(reportOutput.netFlow));
  
  // ── 5. The paper ───────────────────────────────────────────────────────────
  const company = {
    companyName: 'بقالة الشرق',
    branchName: 'فرع القاهرة',
    taxRegistrationNumber: '123-456-789',
  };
  const receipt = buildReceiptDocument(
    {
      orderId: order.id,
      lines: order.lines.map((l) => ({
        name: l.productVariantId === 'variant-meat' ? 'لحمة بلدي' : 'بنزين ٩٢',
        qty: l.quantity,
        unitPricePiasters: l.unitPricePiasters,
        lineTotalPiasters: l.lineTotalPiasters,
      })),
      subtotalPiasters: order.subtotalPiasters,
      grandTotalPiasters: order.grandTotalPiasters,
      cashierId: 'cashier-1',
      createdAt: new Date().toISOString(),
    },
    { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'ج.م', timeZone: 'Africa/Cairo' },
  );
  const items = receipt.body.type === 'items' ? receipt.body.items : [];
  console.log(
    '6. receipt quantities:',
    items.map((item) => `${item.name} × ${formatQuantity(item.qty, 'latin')} = ${item.lineTotalPiasters}`).join(' | '),
  );
  console.log(
    '   receipt in Arabic numerals:',
    items.map((item) => formatQuantity(item.qty, 'arabic-indic')).join(' , '),
  );
  
  const settings = resolvePrintSettings('receipt-80mm', undefined, { thermalWidthDots: 576 });
  const font = await loadPrintFontNode('regular');
  const bold = await loadPrintFontNode('bold');
  const rendered = renderReceiptRaster(receipt, { font, boldFont: bold, settings });
  const header = Buffer.from(`P5\n${rendered.bitmap.width} ${rendered.bitmap.height}\n255\n`, "ascii");
  const body = Buffer.alloc(rendered.bitmap.width * rendered.bitmap.height);
  for (let row = 0; row < rendered.bitmap.height; row++) {
    for (let column = 0; column < rendered.bitmap.width; column++) {
      body[row * rendered.bitmap.width + column] = rendered.bitmap.get(column, row) ? 0 : 255;
    }
  }
  writeFileSync(`${out}/receipt-weighed.pgm`, Buffer.concat([header, body]));
  console.log('7. receipt raster written to /tmp/drive/receipt-weighed.pgm');
  
  writeFileSync(
    `${out}/drive-summary.json`,
    JSON.stringify(
      {
        request: requestBody,
        order: {
          lines: order.lines.map((l) => ({ q: l.quantity, p: l.unitPricePiasters, total: l.lineTotalPiasters })),
          subtotalPiasters: order.subtotalPiasters,
          grandTotalPiasters: order.grandTotalPiasters,
        },
        movements: movements.map((m) => ({ productId: m.productId, quantity: m.quantity })),
        stockOnHand: balance.quantityOnHand,
        reportNetFlow: reportOutput.netFlow,
      },
      null,
      2,
    ),
  );
  console.log('8. summary written to /tmp/drive/drive-summary.json');
  
    // The figures the drive produced are the assertions, not decoration.
    expect(order.lines.map((l) => l.quantity)).toEqual([1.25, 12.48]);
    expect(order.lines.map((l) => l.lineTotalPiasters)).toEqual([416, 19968]);
    expect(order.subtotalPiasters).toBe(20384);
    expect(movements.map((m) => m.quantity)).toEqual([-1.25, -12.48]);
    expect(balance.quantityOnHand).toBe(8.75);
    expect(reportOutput.netFlow['product-meat']).toBe(-1.25);
    expect(items.map((item) => formatQuantity(item.qty, 'latin'))).toEqual(['1.25', '12.48']);
  }, 30_000);
});
