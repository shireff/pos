import { describe, expect, it } from 'vitest';
import { columnIndex, matchColumnHeader, MENU_COLUMNS } from './columns';
import { isExampleRow } from './plan';
import {
  buildMenuImportTemplate,
  lineTotalFormula,
  MENU_SHEET_NAME,
  VALUES_SHEET_NAME,
  type TemplateCell,
} from './template';

const catalog = {
  units: [
    { name: 'قطعة', abbreviation: 'PCS' },
    { name: 'كرتونة', abbreviation: 'BOX' },
  ],
  categories: [{ name: { ar: 'بقالة', en: 'Groceries' } }],
  taxCategories: [{ name: { ar: 'ضريبة القيمة المضافة ١٤٪', en: 'VAT 14%' } }],
};

const cellText = (cell: TemplateCell): string => (cell.kind === 'text' ? cell.text : '');

describe('the generated template', () => {
  it('carries one header per declared column, each one the importer recognises', () => {
    const [items] = buildMenuImportTemplate({ locale: 'ar', catalog });
    const header = items.rows[0];

    expect(header).toHaveLength(MENU_COLUMNS.length);
    MENU_COLUMNS.forEach((column, index) => {
      expect(cellText(header[index])).toContain(column.header.ar);
      expect(cellText(header[index])).toContain(column.header.en);
      // The same matcher the importer uses must recognise the template's own
      // header. If this fails, the download and the import have drifted.
      expect(matchColumnHeader(cellText(header[index]))?.key).toBe(column.key);
    });
  });

  it('marks the example row so importing it does not create a product', () => {
    const [items] = buildMenuImportTemplate({ locale: 'ar', catalog });
    const exampleName = cellText(items.rows[1][columnIndex('productName')]);

    expect(isExampleRow(exampleName)).toBe(true);
    expect(exampleName).toContain('مثال:');
  });

  it('computes the example line total with a formula over the right columns', () => {
    const [items] = buildMenuImportTemplate({ locale: 'ar', catalog });
    const lineTotal = items.rows[1][columnIndex('lineTotal')];

    expect(lineTotal.kind).toBe('formula');
    if (lineTotal.kind !== 'formula') throw new Error('expected a formula');
    expect(lineTotal.formula).toBe(lineTotalFormula(2));
    // H is the quantity column and J the purchase price, for this column order.
    expect(lineTotal.formula).toBe('H2*J2');
    expect(lineTotal.cached).toBe(222);
  });

  it('writes an English-first header for an English shop and keeps both languages', () => {
    const [items] = buildMenuImportTemplate({ locale: 'en', catalog });
    const header = cellText(items.rows[0][columnIndex('productName')]);

    expect(header.startsWith('Product name')).toBe(true);
    expect(header).toContain('اسم الصنف');
    expect(matchColumnHeader(header)?.key).toBe('productName');
  });

  it('lists the shop own accepted values on the second sheet', () => {
    const [, values] = buildMenuImportTemplate({ locale: 'ar', catalog });
    const text = values.rows.flat().map(cellText).join('\n');

    expect(text).toContain('قطعة (PCS)');
    expect(text).toContain('كرتونة (BOX)');
    expect(text).toContain('بقالة');
    expect(text).toContain('ضريبة القيمة المضافة ١٤٪');
    // The column block tells the shop which columns it must fill.
    expect(text).toContain('اسم الصنف / Product name *');
  });

  it('uses sheet names a spreadsheet application accepts', () => {
    for (const name of [MENU_SHEET_NAME, VALUES_SHEET_NAME]) {
      expect(name.length).toBeLessThanOrEqual(31);
      expect(name).not.toMatch(/[\\/?*[\]:]/);
    }
  });
});
