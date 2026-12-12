/**
 * Renders an A4 invoice and a report to PDF so the output can be verified.
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-pdf.ts
 */
import { writeFileSync } from 'node:fs';
import { buildInvoiceDocument, buildReportDocument, resolvePrintSettings } from '@packages/domain-printing';
import { loadPrintFontNode } from '../src/fonts/load-node';
import { renderPdf } from '../src/render/pdf';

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
  ],
  subtotalPiasters: 22000,
  discountPiasters: 500,
  taxPiasters: 2150,
  grandTotalPiasters: 23650,
  cashierId: 'أحمد',
  createdAt: '2026-12-12T10:30:00+02:00',
};

const font = await loadPrintFontNode('regular');
const boldFont = await loadPrintFontNode('bold');

for (const paper of ['A4', 'A5'] as const) {
  const document = buildInvoiceDocument(source, context, paper);
  const settings = resolvePrintSettings(paper === 'A4' ? 'invoice-a4' : 'invoice-a5');
  const rendered = renderPdf(document, { font, boldFont, settings });
  writeFileSync(`/tmp/invoice-${paper}.pdf`, rendered.bytes);
  console.log(`invoice-${paper}.pdf`, rendered.bytes.length, 'bytes,', rendered.pageCount, 'page(s), missing', rendered.missingCodePoints);
}

const report = buildReportDocument(
  {
    reportId: 'daily-sales-2026-12-12',
    title: 'تقرير المبيعات اليومي',
    period: '2026-12-01 → 2026-12-12',
    columns: [
      { key: 'day', label: 'اليوم', weight: 2 },
      { key: 'orders', label: 'الطلبات', weight: 1, align: 'end' },
      { key: 'total', label: 'الإجمالي', weight: 2, align: 'end' },
    ],
    rows: [
      { cells: { day: 'الأحد ١٢/١٢', orders: '٤٢', total: '١٢٬٤٥٠٫٠٠' } },
      { cells: { day: 'السبت ١١/١٢', orders: '٣٨', total: '١٠٬٩٨٠٫٥٠' } },
      { cells: { day: 'الجمعة ١٠/١٢', orders: '٥٥', total: '١٨٬٣٢٠٫٠٠' } },
    ],
    totals: [{ kind: 'grand-total', label: 'الإجمالي', valuePiasters: 4175050 }],
    generatedAt: '2026-12-12T23:00:00+02:00',
  },
  context,
);
const reportRendered = renderPdf(report, { font, boldFont, settings: resolvePrintSettings('report') });
writeFileSync('/tmp/report-A4.pdf', reportRendered.bytes);
console.log('report-A4.pdf', reportRendered.bytes.length, 'bytes,', reportRendered.pageCount, 'page(s)');
