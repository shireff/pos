/**
 * Renders the redesigned A4 in both languages, and the unlinked-tenant variant,
 * so the design can be judged at print size rather than in a zoomed screenshot.
 *
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-languages.ts
 */
import { writeFileSync } from 'node:fs';
import { buildInvoiceDocument, labelsFor, resolvePrintSettings, withInvoiceQr } from '@packages/domain-printing';
import type { PrintLocale } from '@packages/domain-printing';
import { loadFontBytesNode } from '../src/fonts/load-node';
import { renderHtml } from '../src/render/html';
import { renderPdf } from '../src/render/pdf';
import { loadPrintFontNode } from '../src/fonts/load-node';

const tenant = { licensedName: 'شركة الشرق للتجارة', vatNumber: '310123456700003', eInvoicingEnabled: true };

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

const englishLines = [
  { name: 'Fresh milk', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
  { name: 'Baladi bread', qty: 1, unitPricePiasters: 500, lineTotalPiasters: 500 },
  { name: 'White cheese', qty: 1, unitPricePiasters: 4250, lineTotalPiasters: 4250 },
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
});

const fontBytes = await loadFontBytesNode('regular');
const boldFontBytes = await loadFontBytesNode('bold');
const font = await loadPrintFontNode('regular');
const boldFont = await loadPrintFontNode('bold');

for (const [name, locale, linked] of [
  ['ar-linked', 'ar', true],
  ['en-linked', 'en', true],
  ['ar-unlinked', 'ar', false],
  ['en-unlinked', 'en', false],
] as const) {
  const context = contextFor(locale, linked);
  const plain = buildInvoiceDocument(
    { ...source, lines: locale === 'ar' ? source.lines : englishLines },
    context,
    'A4',
  );
  const document = linked ? withInvoiceQr(plain, tenant) : plain;
  const settings = resolvePrintSettings('invoice-a4');
  writeFileSync(`/tmp/a4-${name}.html`, renderHtml(document, { settings, fontBytes, boldFontBytes }));
  writeFileSync(`/tmp/a4-${name}.pdf`, renderPdf(document, { settings, font, boldFont }).bytes);
  console.log(name, 'title:', document.title, '| labels:', labelsFor(locale).taxInvoiceTitle, '| qr:', document.fiscalQr ? 'yes' : 'no');
}
