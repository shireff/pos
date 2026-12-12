/**
 * Writes the menu import template to /downloads so it can be opened in a real
 * spreadsheet application and looked at.
 * Run with: npx vite-node apps/backend/tools/emit-menu-template.ts
 */
import { writeFileSync } from 'node:fs';
import { buildMenuImportTemplate } from '@packages/domain-catalog';
import { XlsxMenuTemplateWriter } from '../src/lib/menu-import';

const sheets = buildMenuImportTemplate({
  locale: 'ar',
  catalog: {
    units: [
      { name: 'قطعة', abbreviation: 'PCS' },
      { name: 'كرتونة', abbreviation: 'BOX' },
      { name: 'كيلوجرام', abbreviation: 'KG' },
    ],
    categories: [
      { name: { ar: 'بقالة', en: 'Groceries' } },
      { name: { ar: 'مشروبات', en: 'Beverages' } },
    ],
    taxCategories: [{ name: { ar: 'ضريبة القيمة المضافة ١٤٪', en: 'VAT 14%' } }],
  },
});

const file = new XlsxMenuTemplateWriter().write(sheets);
writeFileSync('/downloads/menu-import-template.xlsx', file.bytes);
console.log(`wrote ${file.fileName}: ${file.bytes.length} bytes`);
