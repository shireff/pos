/**
 * Renders an invoice HTML sample with a configurable number of lines, so the
 * browser print path can be exercised at the size a busy shop actually prints.
 * Run with: npx vite-node packages/infrastructure/printing/tools/render-html.ts [lines]
 */
import { writeFileSync } from 'node:fs';
import { buildInvoiceDocument, resolvePrintSettings, type ReceiptSourceLine } from '@packages/domain-printing';
import { loadFontBytesNode } from '../src/fonts/load-node';
import { renderHtml } from '../src/render/html';

const lineCount = Number(process.argv[2] ?? 12);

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

const CATALOGUE: ReadonlyArray<[string, number]> = [
  ['حليب طازج', 1500],
  ['خبز بلدي', 500],
  ['جبن أبيض', 4250],
  ['زيت زيتون بكر ممتاز ١ لتر', 12000],
  ['Sugar 1kg سكر', 750],
  ['مياه معدنية ١٫٥ لتر', 400],
  ['شاي أسود ٢٥٠ جم', 3750],
  ['Cleaning spray منظف', 6800],
  ['أرز مصري ٥ كجم', 18500],
  ['لبن رايب', 900],
  ['عصير برتقال ١ لتر', 2950],
  ['بسكويت شاي', 1250],
  ['معكرونة إسباجتي ٤٠٠ جم', 1100],
  ['صلصة طماطم ٨٠٠ جم', 1650],
  ['دقيق فاخر ١ كجم', 2100],
  ['سمن بلدي ٥٠٠ جم', 9400],
  ['عسل نحل ٥٠٠ جم', 15000],
  ['قهوة تركي ١٠٠ جم', 4300],
  ['شوكولاتة بالبندق', 3200],
  ['مناديل ورقية ٢٠٠', 850],
];

const lines: ReceiptSourceLine[] = Array.from({ length: lineCount }, (_, index) => {
  const [name, price] = CATALOGUE[index % CATALOGUE.length];
  const qty = (index % 4) + 1;
  return {
    name: index >= CATALOGUE.length ? `${name} (${Math.floor(index / CATALOGUE.length) + 1})` : name,
    qty,
    unitPricePiasters: price,
    lineTotalPiasters: price * qty,
  };
});

const subtotal = lines.reduce((sum, line) => sum + line.lineTotalPiasters, 0);
const discount = Math.round(subtotal * 0.02);
const tax = Math.round((subtotal - discount) * 0.1);

const source = {
  orderId: 'ORD-2026-0042',
  lines,
  subtotalPiasters: subtotal,
  discountPiasters: discount,
  taxPiasters: tax,
  grandTotalPiasters: subtotal - discount + tax,
  cashierId: 'أحمد',
  createdAt: '2026-12-12T10:30:00+02:00',
};

const fontBytes = await loadFontBytesNode('regular');
const boldFontBytes = await loadFontBytesNode('bold');

for (const paper of ['A4', 'A5'] as const) {
  const document = buildInvoiceDocument(source, context, paper);
  const settings = resolvePrintSettings(paper === 'A4' ? 'invoice-a4' : 'invoice-a5');
  const html = renderHtml(document, { settings, fontBytes, boldFontBytes });
  writeFileSync(`/tmp/invoice-${paper}-${lineCount}.html`, html);
  console.log(`invoice-${paper}-${lineCount}.html`, lineCount, 'lines,', html.length, 'chars');
}
