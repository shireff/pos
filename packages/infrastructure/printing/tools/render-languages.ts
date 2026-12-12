/**
 * Renders the redesigned A4 in both languages, and the unlinked-tenant variant,
 * so the design can be judged at print size rather than in a zoomed screenshot.
 *
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-languages.ts
 */
import { writeFileSync } from 'node:fs';
import {
  buildInvoiceDocument,
  defaultTenantPrintTemplate,
  labelsFor,
  resolvePrintSettings,
  withFiscalQr,
} from '@packages/domain-printing';
import type { PrintLocale } from '@packages/domain-printing';
import { loadFontBytesNode } from '../src/fonts/load-node';
import { renderHtml } from '../src/render/html';
import { renderPdf } from '../src/render/pdf';
import { sampleFiscalQr } from './sample-qr';
import { loadPrintFontNode } from '../src/fonts/load-node';

const tenant = { licensedName: 'شركة الشرق للتجارة', vatNumber: '310123456700003', eInvoicingEnabled: true };

const taxable = 22350 - 250;
const tax = Math.round(taxable * 0.14);
const source = {
  orderId: 'ORD-2026-0042',
  lines: [
    { name: 'حليب طازج ١ لتر', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
    { name: 'خبز بلدي', qty: 3, unitPricePiasters: 500, lineTotalPiasters: 1500 },
    { name: 'جبن أبيض', qty: 1, unitPricePiasters: 4250, lineTotalPiasters: 4250 },
    { name: 'أرز مصري ١ كجم', qty: 2, unitPricePiasters: 3200, lineTotalPiasters: 6400 },
    { name: 'سكر ناعم ١ كجم', qty: 1, unitPricePiasters: 2800, lineTotalPiasters: 2800 },
    { name: 'عصير برتقال ١ لتر', qty: 2, unitPricePiasters: 2200, lineTotalPiasters: 4400 },
  ],
  subtotalPiasters: 22350,
  discountPiasters: 250,
  taxPiasters: tax,
  grandTotalPiasters: taxable + tax,
  cashierId: 'أحمد',
  createdAt: '2026-12-12T10:30:00+02:00',
};

const englishLines = [
  { name: 'Fresh milk 1L', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
  { name: 'Baladi bread', qty: 3, unitPricePiasters: 500, lineTotalPiasters: 1500 },
  { name: 'White cheese', qty: 1, unitPricePiasters: 4250, lineTotalPiasters: 4250 },
  { name: 'Egyptian rice 1kg', qty: 2, unitPricePiasters: 3200, lineTotalPiasters: 6400 },
  { name: 'Fine sugar 1kg', qty: 1, unitPricePiasters: 2800, lineTotalPiasters: 2800 },
  { name: 'Orange juice 1L', qty: 2, unitPricePiasters: 2200, lineTotalPiasters: 4400 },
];

const contextFor = (locale: PrintLocale, linked: boolean) => ({
  company: {
    companyName: locale === 'ar' ? 'متجر الشرق' : 'Al Sharq Market',
    licenseName: locale === 'ar' ? tenant.licensedName : 'Al Sharq Trading Co.',
    branchName: locale === 'ar' ? 'فرع القاهرة - المعادي' : 'Cairo - Maadi branch',
    branchAddress: locale === 'ar' ? '١٢ شارع ٩، المعادي، القاهرة' : '12 Street 9, Maadi, Cairo',
    phone: '01012345678',
    taxRegistrationNumber: linked ? tenant.vatNumber : undefined,
  },
  locale,
  // Arabic page: Arabic-Indic digits, because that is how the customer reading an
  // Arabic invoice reads its figures. English page: Western digits. Identifiers
  // (the VAT number) and the fiscal code stay Latin on both, because they are
  // read by systems and by inspectors rather than by the customer.
  numerals: (locale === 'ar' ? 'arabic-indic' : 'latin') as 'arabic-indic' | 'latin',
  currencyCode: locale === 'ar' ? 'ج.م' : 'EGP',
  timeZone: 'Africa/Cairo',
  vatRatePercent: 14,
  eInvoicingEnabled: linked,
  notes: [
    locale === 'ar'
      ? 'الاسترجاع خلال ١٤ يوماً بشرط إبراز الفاتورة.'
      : 'Returns within 14 days with the invoice.',
  ],
});

const fontBytes = await loadFontBytesNode('regular');
const boldFontBytes = await loadFontBytesNode('bold');
const font = await loadPrintFontNode('regular');
const boldFont = await loadPrintFontNode('bold');

/** A layout the shop switched the watermark on in, to show what that looks like. */
const standard = defaultTenantPrintTemplate('invoice-a4');
const markedTemplate = {
  ...standard,
  blocks: standard.blocks.map((block) => (block.id === 'watermark' ? { ...block, visible: true } : block)),
};

for (const [name, locale, linked, customer, watermark] of [
  ['ar-linked', 'ar', true, true, false],
  ['en-linked', 'en', true, true, false],
  ['ar-unlinked', 'ar', false, false, false],
  ['en-unlinked', 'en', false, false, false],
  ['ar-watermark', 'ar', true, true, true],
] as const) {
  const context = { ...contextFor(locale, linked), ...(watermark ? { template: markedTemplate } : {}) };
  const plain = buildInvoiceDocument(
    {
      ...source,
      lines: locale === 'ar' ? source.lines : englishLines,
      // An anonymous sale prints no customer pair; a recorded one prints it beside
      // the cashier, which is what fills the second column of the pairs grid.
      ...(customer ? { customerName: locale === 'ar' ? 'منى عبد الرحمن' : 'Mona Abdel Rahman' } : {}),
      payments: [{ methodLabel: locale === 'ar' ? 'نقدي' : 'Cash', amountPiasters: source.grandTotalPiasters }],
      tenderedPiasters: 26000,
      changePiasters: 26000 - source.grandTotalPiasters,
    },
    context,
    'A4',
  );
  const document = linked
    ? withFiscalQr(
        plain,
        sampleFiscalQr(plain, locale === 'ar' ? tenant.licensedName : 'Al Sharq Trading Co.', tenant.vatNumber),
      )
    : plain;
  const settings = resolvePrintSettings('invoice-a4');
  writeFileSync(`/tmp/a4-${name}.html`, renderHtml(document, { settings, fontBytes, boldFontBytes }));
  writeFileSync(`/tmp/a4-${name}.pdf`, renderPdf(document, { settings, font, boldFont }).bytes);
  console.log(name, 'title:', document.title, '| labels:', labelsFor(locale).taxInvoiceTitle, '| qr:', document.fiscalQr ? 'yes' : 'no');
}
