/**
 * Renders a full 80mm receipt to a PGM image so the output can be inspected.
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-receipt.ts
 */
import { writeFileSync } from 'node:fs';
import { buildReceiptDocument, resolvePrintSettings } from '@packages/domain-printing';
import { loadPrintFontNode } from '../src/fonts/load-node';
import { renderReceiptRaster } from '../src/render/escpos-raster';

const company = {
  companyName: 'متجر الشرق',
  licenseName: 'شركة الشرق للتجارة',
  branchName: 'فرع القاهرة - المعادي',
  branchAddress: '١٢ شارع ٩، المعادي، القاهرة',
  phone: '01012345678',
  taxRegistrationNumber: '123-456-789',
};

const document = buildReceiptDocument(
  {
    orderId: 'ORD-2026-0042',
    lines: [
      { name: 'حليب طازج', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
      { name: 'خبز بلدي', qty: 1, unitPricePiasters: 500, lineTotalPiasters: 500 },
      { name: 'جبن أبيض', qty: 1, unitPricePiasters: 4250, lineTotalPiasters: 4250 },
      { name: 'زيت زيتون ١ لتر', qty: 1, unitPricePiasters: 12000, lineTotalPiasters: 12000 },
    ],
    subtotalPiasters: 19750,
    discountPiasters: 500,
    taxPiasters: 1925,
    grandTotalPiasters: 21175,
    cashierId: 'أحمد',
    createdAt: '2026-12-12T10:30:00+02:00',
  },
  { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'ج.م', timeZone: 'Africa/Cairo' },
);

const settings = resolvePrintSettings('receipt-80mm', undefined, { thermalWidthDots: 576 });
const font = await loadPrintFontNode('regular');
const bold = await loadPrintFontNode('bold');

const rendered = renderReceiptRaster(document, { font, boldFont: bold, settings });
console.log('bitmap', rendered.bitmap.width, 'x', rendered.bitmap.height, 'ink', rendered.bitmap.inkCount);
console.log('escpos bytes', rendered.bytes.length, 'missing', rendered.missingCodePoints);

const header = Buffer.from(`P5\n${rendered.bitmap.width} ${rendered.bitmap.height}\n255\n`, 'ascii');
const body = Buffer.alloc(rendered.bitmap.width * rendered.bitmap.height);
for (let row = 0; row < rendered.bitmap.height; row++) {
  for (let column = 0; column < rendered.bitmap.width; column++) {
    body[row * rendered.bitmap.width + column] = rendered.bitmap.get(column, row) ? 0 : 255;
  }
}
writeFileSync('/tmp/receipt-80mm.pgm', Buffer.concat([header, body]));
writeFileSync('/tmp/receipt-80mm.bin', rendered.bytes);
console.log('wrote /tmp/receipt-80mm.pgm and .bin');
