/**
 * Renders the same invoice twice: as the standard layout prints it, and as a shop
 * that edited the layout prints it.
 *
 * This is the evidence that the layout model reaches paper. The two PDFs come from
 * one source sale and one renderer; the only difference between them is the
 * layout, and the edits are the three an owner actually asked for: a word
 * changed, a line removed, the total made bigger.
 *
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-template-samples.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyTemplateEdit,
  buildInvoiceDocument,
  defaultTenantPrintTemplate,
  resolvePrintSettings,
  serialiseTenantPrintTemplate,
  withFiscalQr,
  type DocumentContext,
  type TenantPrintTemplate,
} from '@packages/domain-printing';
import { loadPrintFontNode } from '../src/fonts/load-node';
import { renderPdf } from '../src/render/pdf';
import { renderHtml } from '../src/render/html';
import { sampleFiscalQr } from './sample-qr';

const outDir = process.env.SAMPLE_OUT_DIR ?? '/tmp/print-samples';
mkdirSync(outDir, { recursive: true });

const company = {
  companyName: 'متجر الشرق',
  licenseName: 'شركة الشرق للتجارة',
  branchName: 'فرع القاهرة - المعادي',
  branchAddress: '١٢ شارع ٩، المعادي، القاهرة',
  phone: '01012345678',
  taxRegistrationNumber: '123-456-789',
};

const tenant = { licensedName: 'شركة الشرق للتجارة', vatNumber: '123-456-789', eInvoicingEnabled: true };

const source = {
  orderId: 'ORD-2026-0042',
  lines: [
    { name: 'حليب طازج ١ لتر', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
    { name: 'خبز بلدي', qty: 1, unitPricePiasters: 500, lineTotalPiasters: 500 },
    { name: 'جبن أبيض', qty: 1, unitPricePiasters: 4250, lineTotalPiasters: 4250 },
    { name: 'زيت زيتون بكر ممتاز ١ لتر', qty: 1, unitPricePiasters: 12000, lineTotalPiasters: 12000 },
  ],
  subtotalPiasters: 19750,
  discountPiasters: 500,
  taxPiasters: 2695,
  grandTotalPiasters: 21945,
  cashierId: 'أحمد',
  createdAt: '2026-12-12T10:30:00+02:00',
};

const context: DocumentContext = {
  company,
  locale: 'ar',
  numerals: 'arabic-indic',
  currencyCode: 'ج.م',
  timeZone: 'Africa/Cairo',
};

const protection = { eInvoicingEnabled: true };

function edit(template: TenantPrintTemplate, operation: Parameters<typeof applyTemplateEdit>[1]): TenantPrintTemplate {
  const result = applyTemplateEdit(template, operation, protection);
  if (!result.changed) throw new Error(`sample edit refused: ${result.violations[0]?.message.en ?? operation.type}`);
  return result.template;
}

let edited = defaultTenantPrintTemplate('invoice-a4', 'centred');
// 1. change a static word
edited = edit(edited, { type: 'set-field-text', block: 'title', field: 'title-document', text: 'فاتورة مبدئية' });
// 2. remove a field: the cashier line
edited = edit(edited, { type: 'set-field-visible', block: 'meta', field: 'meta-cashier', visible: false });
// 3. make a field bigger: the total
edited = edit(edited, { type: 'set-field-scale', block: 'totals', field: 'total-grand-total', scale: 1.8 });

const standard = defaultTenantPrintTemplate('invoice-a4', 'centred');
const settings = resolvePrintSettings('invoice-a4');
const font = await loadPrintFontNode('regular');
const boldFont = await loadPrintFontNode('bold');

for (const [name, template] of [
  ['before', standard],
  ['after', edited],
] as const) {
  const plain = buildInvoiceDocument(source, { ...context, template }, 'A4');
  const document = withFiscalQr(plain, sampleFiscalQr(plain, tenant.licensedName, tenant.vatNumber));
  const pdf = renderPdf(document, { font, boldFont, settings });
  writeFileSync(join(outDir, `invoice-${name}.pdf`), pdf.bytes);
  writeFileSync(
    join(outDir, `invoice-${name}.html`),
    renderHtml(document, { settings, fontBytes: new Uint8Array(0), boldFontBytes: new Uint8Array(0) }),
    'utf-8',
  );
  console.log(`${name}: ${pdf.pageCount} page(s), ${pdf.bytes.length} bytes`);
}

writeFileSync(join(outDir, 'invoice-after.print-template.xml'), serialiseTenantPrintTemplate(edited), 'utf-8');
writeFileSync(join(outDir, 'invoice-before.print-template.xml'), serialiseTenantPrintTemplate(standard), 'utf-8');
console.log(`samples written to ${outDir}`);
