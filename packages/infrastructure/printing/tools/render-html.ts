/**
 * Renders the A4 and A5 invoice HTML to files so the browser print path can be
 * exercised for real (Printing.md 2.4).
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-html.ts
 */
import { writeFileSync } from 'node:fs';
import { buildInvoiceDocument, resolvePrintSettings } from '@packages/domain-printing';
import { loadFontBytesNode } from '../src/fonts/load-node';
import { renderHtml } from '../src/render/html';

const company = {
  companyName: 'متجر الشرق',
  licenseName: 'شركة الشرق للتجارة',
  branchName: 'فرع القاهرة - المعادي',
  branchAddress: '١٢ شارع ٩، المعادي، القاهرة',
  phone: '01012345678',
  taxRegistrationNumber: '123-456-789',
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
    { name: 'زيت زيتون بكر ممتاز ١ لتر', qty: 1, unitPricePiasters: 12000, lineTotalPiasters: 12000 },
    { name: 'Sugar 1kg سكر', qty: 3, unitPricePiasters: 750, lineTotalPiasters: 2250 },
    { name: 'مياه معدنية ١٫٥ لتر', qty: 6, unitPricePiasters: 400, lineTotalPiasters: 2400 },
    { name: 'شاي أسود ٢٥٠ جم', qty: 2, unitPricePiasters: 3750, lineTotalPiasters: 7500 },
    { name: 'Cleaning spray منظف', qty: 1, unitPricePiasters: 6800, lineTotalPiasters: 6800 },
    { name: 'أرز مصري ٥ كجم', qty: 1, unitPricePiasters: 18500, lineTotalPiasters: 18500 },
    { name: 'لبن رايب', qty: 4, unitPricePiasters: 900, lineTotalPiasters: 3600 },
    { name: 'عصير برتقال ١ لتر', qty: 2, unitPricePiasters: 2950, lineTotalPiasters: 5900 },
    { name: 'بسكويت شاي', qty: 3, unitPricePiasters: 1250, lineTotalPiasters: 3750 },
  ],
  subtotalPiasters: 68750,
  discountPiasters: 1500,
  taxPiasters: 6725,
  grandTotalPiasters: 73975,
  cashierId: 'أحمد',
  createdAt: '2026-12-12T10:30:00+02:00',
};

const fontBytes = await loadFontBytesNode('regular');
const boldFontBytes = await loadFontBytesNode('bold');

for (const paper of ['A4', 'A5'] as const) {
  const document = buildInvoiceDocument(source, context, paper);
  const settings = resolvePrintSettings(paper === 'A4' ? 'invoice-a4' : 'invoice-a5');
  const html = renderHtml(document, { settings, fontBytes, boldFontBytes });
  writeFileSync(`/tmp/invoice-${paper}.html`, html);
  console.log(`invoice-${paper}.html`, html.length, 'chars');
}
