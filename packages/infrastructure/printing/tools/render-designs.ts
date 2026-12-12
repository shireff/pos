/**
 * Renders both page compositions (centred and split) for A4, A5 and the 80mm
 * receipt, and prints the ZATCA payload each one carries so every rendered code
 * can be decoded and compared against it.
 *
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-designs.ts
 */
import { writeFileSync } from 'node:fs';
import { buildInvoiceDocument, buildReceiptDocument, resolvePrintSettings, withFiscalQr } from '@packages/domain-printing';
import { sampleFiscalQr } from './sample-qr';
import type { PrintDesign } from '../src/render/flow';
import { loadFontBytesNode, loadPrintFontNode } from '../src/fonts/load-node';
import { renderReceiptRaster } from '../src/render/escpos-raster';
import { renderPdf } from '../src/render/pdf';
import { renderHtml } from '../src/render/html';

const tenant = { licensedName: 'شركة الشرق للتجارة', vatNumber: '310123456700003', eInvoicingEnabled: true };

const company = {
  companyName: 'متجر الشرق',
  licenseName: tenant.licensedName,
  branchName: 'فرع القاهرة - المعادي',
  branchAddress: '١٢ شارع ٩، المعادي، القاهرة',
  phone: '01012345678',
  taxRegistrationNumber: tenant.vatNumber,
};

const context = {
  company,
  locale: 'ar' as const,
  numerals: 'arabic-indic' as const,
  currencyCode: 'ج.م',
  timeZone: 'Africa/Cairo',
};

const taxable = 7750 - 250;
const tax = Math.round(taxable * 0.14);
const source = {
  orderId: 'ORD-2026-0042',
  lines: [
    { name: 'حليب طازج', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
    { name: 'خبز بلدي', qty: 1, unitPricePiasters: 500, lineTotalPiasters: 500 },
    { name: 'جبن أبيض', qty: 1, unitPricePiasters: 4250, lineTotalPiasters: 4250 },
  ],
  subtotalPiasters: 7750,
  discountPiasters: 250,
  taxPiasters: tax,
  grandTotalPiasters: taxable + tax,
  cashierId: 'أحمد',
  createdAt: '2026-12-12T10:30:00+02:00',
};

const font = await loadPrintFontNode('regular');
const boldFont = await loadPrintFontNode('bold');

const designs: PrintDesign[] = ['centred', 'split'];
for (const design of designs) {
  // The payload is the fiscal lane's; these tools stand in for the use case that
  // hands it over in production.
  const receiptPlain = buildReceiptDocument(source, context);
  const receipt = withFiscalQr(receiptPlain, sampleFiscalQr(receiptPlain, tenant.licensedName, tenant.vatNumber));
  const a4Plain = buildInvoiceDocument(source, context, 'A4');
  const a4 = withFiscalQr(a4Plain, sampleFiscalQr(a4Plain, tenant.licensedName, tenant.vatNumber));
  const a5Plain = buildInvoiceDocument(source, context, 'A5');
  const a5 = withFiscalQr(a5Plain, sampleFiscalQr(a5Plain, tenant.licensedName, tenant.vatNumber));
  console.log(`PAYLOAD ${design}`, receipt.fiscalQr?.payload);

  const raster = renderReceiptRaster(receipt, {
    font,
    boldFont,
    design,
    settings: resolvePrintSettings('receipt-80mm', undefined, { thermalWidthDots: 576 }),
  });
  const header = Buffer.from(`P5\n${raster.bitmap.width} ${raster.bitmap.height}\n255\n`, 'ascii');
  const body = Buffer.alloc(raster.bitmap.width * raster.bitmap.height);
  for (let row = 0; row < raster.bitmap.height; row++) {
    for (let column = 0; column < raster.bitmap.width; column++) {
      body[row * raster.bitmap.width + column] = raster.bitmap.get(column, row) ? 0 : 255;
    }
  }
  writeFileSync(`/tmp/design-${design}-receipt.pgm`, Buffer.concat([header, body]));
  console.log('receipt', design, raster.bitmap.width, 'x', raster.bitmap.height);

  const fontBytes = await loadFontBytesNode('regular');
  const boldFontBytes = await loadFontBytesNode('bold');
  for (const [name, document] of [['a4', a4], ['a5', a5]] as const) {
    const settings = resolvePrintSettings(document.kind);
    const html = renderHtml(document, { settings, design, fontBytes, boldFontBytes });
    writeFileSync(`/tmp/design-${design}-${name}.html`, html);
    const pdf = renderPdf(document, { settings, design, font, boldFont });
    writeFileSync(`/tmp/design-${design}-${name}.pdf`, pdf.bytes);
    console.log('pdf', design, name, 'pages', pdf.pageCount, 'missing', pdf.missingCodePoints.length);
  }
}
