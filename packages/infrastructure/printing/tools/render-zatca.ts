/**
 * Renders the ZATCA QR into all three outputs and prints the expected payload,
 * so the rendered files can be decoded by an independent decoder and compared.
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-zatca.ts
 */
import { writeFileSync } from 'node:fs';
import { buildInvoiceDocument, buildReceiptDocument, resolvePrintSettings, withFiscalQr } from '@packages/domain-printing';
import { sampleFiscalQr } from './sample-qr';
import { loadPrintFontNode, loadFontBytesNode } from '../src/fonts/load-node';
import { renderReceiptRaster } from '../src/render/escpos-raster';
import { renderPdf } from '../src/render/pdf';
import { renderHtml } from '../src/render/html';

const tenant = {
  licensedName: 'شركة الشرق للتجارة',
  vatNumber: '310123456700003',
  eInvoicingEnabled: true,
};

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

const source = {
  orderId: 'ORD-2026-0042',
  lines: [
    { name: 'حليب طازج', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
    { name: 'خبز بلدي', qty: 1, unitPricePiasters: 500, lineTotalPiasters: 500 },
    { name: 'جبن أبيض', qty: 1, unitPricePiasters: 4250, lineTotalPiasters: 4250 },
  ],
  subtotalPiasters: 7750,
  discountPiasters: 250,
  // The tenant's configured rate, Egypt's standard 14%, applied to the discounted
  // taxable amount: (7750 - 250) * 0.14 = 1050.
  taxPiasters: Math.round((7750 - 250) * 0.14),
  grandTotalPiasters: 7750 - 250 + Math.round((7750 - 250) * 0.14),
  cashierId: 'أحمد',
  createdAt: '2026-12-12T10:30:00+02:00',
};

const receiptPlain = buildReceiptDocument(source, context);
const receipt = withFiscalQr(receiptPlain, sampleFiscalQr(receiptPlain, tenant.licensedName, tenant.vatNumber));
const a4Plain = buildInvoiceDocument(source, context, 'A4');
const invoiceA4 = withFiscalQr(a4Plain, sampleFiscalQr(a4Plain, tenant.licensedName, tenant.vatNumber));
const a5Plain = buildInvoiceDocument(source, context, 'A5');
const invoiceA5 = withFiscalQr(a5Plain, sampleFiscalQr(a5Plain, tenant.licensedName, tenant.vatNumber));

console.log('EXPECTED_PAYLOAD', receipt.fiscalQr?.payload);
console.log('EXPECTED_PAYLOAD_LENGTH', receipt.fiscalQr?.payload.length);

const font = await loadPrintFontNode('regular');
const boldFont = await loadPrintFontNode('bold');

// 1. 80mm thermal raster.
const raster = renderReceiptRaster(receipt, {
  font,
  boldFont,
  settings: resolvePrintSettings('receipt-80mm', undefined, { thermalWidthDots: 576 }),
});
const header = Buffer.from(`P5\n${raster.bitmap.width} ${raster.bitmap.height}\n255\n`, 'ascii');
const body = Buffer.alloc(raster.bitmap.width * raster.bitmap.height);
for (let row = 0; row < raster.bitmap.height; row++) {
  for (let column = 0; column < raster.bitmap.width; column++) {
    body[row * raster.bitmap.width + column] = raster.bitmap.get(column, row) ? 0 : 255;
  }
}
writeFileSync('/tmp/zatca-receipt.pgm', Buffer.concat([header, body]));
console.log('receipt raster', raster.bitmap.width, 'x', raster.bitmap.height);

// 2. PDF, A4 and A5.
for (const [name, document] of [
  ['A4', invoiceA4],
  ['A5', invoiceA5],
] as const) {
  const rendered = renderPdf(document, { font, boldFont, settings: resolvePrintSettings(name === 'A4' ? 'invoice-a4' : 'invoice-a5') });
  writeFileSync(`/tmp/zatca-${name}.pdf`, rendered.bytes);
  console.log(`pdf ${name}`, rendered.bytes.length, 'bytes');
}

// 3. HTML for the platform print path.
const fontBytes = await loadFontBytesNode('regular');
const boldBytes = await loadFontBytesNode('bold');
for (const [name, document] of [
  ['A4', invoiceA4],
  ['A5', invoiceA5],
] as const) {
  const html = renderHtml(document, {
    settings: resolvePrintSettings(name === 'A4' ? 'invoice-a4' : 'invoice-a5'),
    fontBytes,
    boldFontBytes: boldBytes,
  });
  writeFileSync(`/tmp/zatca-${name}.html`, html);
  console.log(`html ${name}`, html.length, 'chars');
}

// The tenant that must NOT get a QR. Whether a tenant qualifies is the fiscal use
// case's decision now, and it arrives here as a document with no payload: printing
// prints a code when it is handed one and prints nothing otherwise.
const noVat = withFiscalQr(buildInvoiceDocument(source, context, 'A4'));
const disabled = withFiscalQr(buildInvoiceDocument(source, context, 'A4'));
console.log('NO_VAT_QR', noVat.fiscalQr === undefined ? 'absent' : 'PRESENT (wrong)');
console.log('DISABLED_QR', disabled.fiscalQr === undefined ? 'absent' : 'PRESENT (wrong)');
