/**
 * Renders one sale through both paths so they can be compared side by side.
 *
 * Run with: npx vite-node packages/infrastructure/printing/tools/compare-paths.ts
 */
import { writeFileSync } from 'node:fs';
import { buildInvoiceDocument, resolvePrintSettings, withFiscalQr } from '@packages/domain-printing';
import { sampleFiscalQr } from './sample-qr';
import type { PrintLocale } from '@packages/domain-printing';
import { loadFontBytesNode, loadPrintFontNode } from '../src/fonts/load-node';
import { renderHtml } from '../src/render/html';
import { renderPdf } from '../src/render/pdf';

const tenant = { licensedName: 'شركة الشرق للتجارة', vatNumber: '310123456700003', eInvoicingEnabled: true };

const arLines = [
  { name: 'حليب طازج ١ لتر', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
  { name: 'خبز بلدي', qty: 3, unitPricePiasters: 500, lineTotalPiasters: 1500 },
  { name: 'جبن أبيض', qty: 1, unitPricePiasters: 4250, lineTotalPiasters: 4250 },
  { name: 'أرز مصري ١ كجم', qty: 2, unitPricePiasters: 3200, lineTotalPiasters: 6400 },
  { name: 'سكر ناعم ١ كجم', qty: 1, unitPricePiasters: 2800, lineTotalPiasters: 2800 },
  { name: 'عصير برتقال ١ لتر', qty: 2, unitPricePiasters: 2200, lineTotalPiasters: 4400 },
];

const taxable = 22350 - 250;
const tax = Math.round(taxable * 0.14);
const source = {
  orderId: 'ORD-2026-0042',
  lines: arLines,
  subtotalPiasters: 22350,
  discountPiasters: 250,
  taxPiasters: tax,
  grandTotalPiasters: taxable + tax,
  cashierId: 'أحمد',
  customerName: 'منى عبد الرحمن',
  payments: [],
  tenderedPiasters: 26000,
  changePiasters: 26000 - (taxable + tax),
  createdAt: '2026-12-12T10:30:00+02:00',
};

const contextFor = (locale: PrintLocale) => ({
  company: {
    companyName: locale === 'ar' ? 'متجر الشرق' : 'Al Sharq Market',
    licenseName: locale === 'ar' ? tenant.licensedName : 'Al Sharq Trading Co.',
    branchName: locale === 'ar' ? 'فرع القاهرة - المعادي' : 'Cairo - Maadi branch',
    branchAddress: locale === 'ar' ? '١٢ شارع ٩، المعادي، القاهرة' : '12 Street 9, Maadi, Cairo',
    phone: '01012345678',
    taxRegistrationNumber: tenant.vatNumber,
  },
  locale,
  numerals: (locale === 'ar' ? 'arabic-indic' : 'latin') as 'arabic-indic' | 'latin',
  currencyCode: locale === 'ar' ? 'ج.م' : 'EGP',
  timeZone: 'Africa/Cairo',
  vatRatePercent: 14,
  eInvoicingEnabled: true,
  notes: [locale === 'ar' ? 'الاسترجاع خلال ١٤ يوماً بشرط إبراز الفاتورة.' : 'Returns within 14 days with the invoice.'],
});

const fontBytes = await loadFontBytesNode('regular');
const boldFontBytes = await loadFontBytesNode('bold');
const font = await loadPrintFontNode('regular');
const boldFont = await loadPrintFontNode('bold');
const settings = resolvePrintSettings('invoice-a4');

for (const locale of ['ar', 'en'] as const) {
  const lines =
    locale === 'ar'
      ? arLines
      : arLines.map((line, index) => ({ ...line, name: ['Fresh milk 1L', 'Baladi bread', 'White cheese', 'Egyptian rice 1kg', 'Fine sugar 1kg', 'Orange juice 1L'][index] ?? line.name }));
  const plain = buildInvoiceDocument(
    {
      ...source,
      lines,
      payments: [{ methodLabel: locale === 'ar' ? 'نقدي' : 'Cash', amountPiasters: taxable + tax }],
    },
    contextFor(locale),
    'A4',
  );
  const document = withFiscalQr(plain, sampleFiscalQr(plain, tenant.licensedName, tenant.vatNumber));
  writeFileSync(`/tmp/same-${locale}.html`, renderHtml(document, { settings, fontBytes, boldFontBytes }));
  writeFileSync(`/downloads/same-${locale}-pdf.pdf`, renderPdf(document, { settings, font, boldFont }).bytes);
  console.log(locale, 'html + pdf written');
}
