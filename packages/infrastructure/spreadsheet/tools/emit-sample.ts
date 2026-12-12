/**
 * Writes a sample workbook so the codec can be checked against real spreadsheet
 * software (openpyxl, LibreOffice) instead of only against itself.
 * Run with: npx vite-node packages/infrastructure/spreadsheet/tools/emit-sample.ts
 */
import { writeFileSync } from 'node:fs';
import { formula, money, num, text, writeXlsx } from '../src';

const bytes = writeXlsx([
  {
    name: 'الأصناف',
    rightToLeft: true,
    headerRow: true,
    columnWidths: { 0: 32, 1: 10, 2: 14, 3: 14 },
    rows: [
      [text('اسم الصنف'), text('الكمية'), text('سعر الشراء'), text('إجمالي السطر')],
      [text('شاي العروسة 250 جم'), num(12), money(18.5), formula('B2*C2', 222)],
      [text('سكر ناعم 1 كجم'), num(6), money(0), formula('B3*C3', 0)],
    ],
  },
  { name: 'القيم المقبولة', rightToLeft: true, headerRow: true, rows: [[text('الوحدة')], [text('قطعة')], [text('كرتونة')]] },
]);

writeFileSync('/tmp/sample.xlsx', bytes);
console.log(`wrote /tmp/sample.xlsx (${bytes.length} bytes)`);
