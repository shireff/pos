/**
 * The template the shop downloads, built from the same table the importer reads.
 *
 * The requirement is that the template cannot drift from the importer, so the
 * template is not a file kept beside the code: it is generated from
 * `MENU_COLUMNS`, the same table `planMenuImport` parses with. Change a header,
 * add a column, mark one required, and the download changes with it. A test
 * asserts the generated headers are exactly the ones the matcher recognises.
 *
 * The second sheet lists the accepted values, which is the only place a shop can
 * learn that the unit it typed is not one of its own units. It is generated from
 * the company's units, categories and tax categories rather than from a fixed
 * list, because "the accepted values" means the values this shop has.
 */
import { columnIndex, headerTextFor, MENU_COLUMNS } from './columns';
import { EXAMPLE_ROW_PREFIXES } from './plan';

/** A cell of the generated template, before it becomes spreadsheet bytes. */
export type TemplateCell =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'number'; readonly value: number; readonly money?: boolean }
  | { readonly kind: 'formula'; readonly formula: string; readonly cached: number }
  | { readonly kind: 'blank' };

/** One sheet of the generated template. */
export interface MenuTemplateSheet {
  readonly name: string;
  readonly rightToLeft: boolean;
  readonly headerRow: boolean;
  readonly widths: Readonly<Record<number, number>>;
  readonly rows: readonly (readonly TemplateCell[])[];
}

/** The values a shop's own catalog accepts, as the second sheet lists them. */
export interface MenuTemplateCatalog {
  readonly units: readonly { readonly name: string; readonly abbreviation: string }[];
  readonly categories: readonly { readonly name: { readonly ar: string; readonly en?: string } }[];
  readonly taxCategories: readonly { readonly name: { readonly ar: string; readonly en?: string } }[];
}

export interface MenuTemplateInput {
  readonly locale: 'ar' | 'en';
  readonly catalog: MenuTemplateCatalog;
}

/** Sheet names. Excel limits a sheet name to 31 characters and forbids / ? * [ ] : */
export const MENU_SHEET_NAME = 'الأصناف (Items)';
export const VALUES_SHEET_NAME = 'القيم (Values)';

const text = (value: string): TemplateCell => ({ kind: 'text', text: value });
const number = (value: number, money = false): TemplateCell => ({ kind: 'number', value, money });
const blank = (): TemplateCell => ({ kind: 'blank' });

/** The `A1`-style reference of a column in the template's first data row. */
function referenceOf(key: Parameters<typeof columnIndex>[0], rowNumber: number): string {
  let index = columnIndex(key);
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (index % 26)) + letters;
    index = Math.floor(index / 26) - 1;
  } while (index >= 0);
  return `${letters}${rowNumber}`;
}

/**
 * The formula the sheet carries for the line total.
 *
 * Quantity x purchase price, written against the columns by name so a column
 * inserted above them moves the formula instead of breaking it.
 */
export function lineTotalFormula(rowNumber: number): string {
  return `${referenceOf('quantity', rowNumber)}*${referenceOf('purchasePrice', rowNumber)}`;
}

/** Builds the two sheets of the template. */
export function buildMenuImportTemplate(input: MenuTemplateInput): MenuTemplateSheet[] {
  const { locale } = input;
  const widths: Record<number, number> = {};
  MENU_COLUMNS.forEach((column, index) => {
    widths[index] = column.width;
  });

  const headerRow: TemplateCell[] = MENU_COLUMNS.map((column) => text(headerTextFor(column, locale)));

  // The example row is marked so the importer skips it. A shop that uploads the
  // template untouched gets no phantom product, and the preview says the example
  // row was skipped rather than silently ignoring a row.
  const examplePrefix = locale === 'ar' ? EXAMPLE_ROW_PREFIXES[0] : EXAMPLE_ROW_PREFIXES[1];
  const exampleRow: TemplateCell[] = MENU_COLUMNS.map((column) => {
    if (column.key === 'productName') {
      const example = column.example ? column.example[locale] : '';
      return text(`${examplePrefix} ${String(example)}`);
    }
    if (column.key === 'lineTotal') {
      // The cached value is what the shop sees before Excel recalculates, so the
      // example reads as a computed row even in a viewer that does not calculate.
      return { kind: 'formula', formula: lineTotalFormula(2), cached: 222 };
    }
    if (!column.example) return blank();
    const example = column.example[locale];
    if (typeof example === 'number') {
      return number(example, column.kind === 'money');
    }
    return example === '' ? blank() : text(String(example));
  });

  const valueRows: TemplateCell[][] = [];
  valueRows.push([text(locale === 'ar' ? 'القيمة / Value' : 'Value / القيمة'), text(locale === 'ar' ? 'النوع / Kind' : 'Kind / النوع')]);
  for (const unit of input.catalog.units) {
    valueRows.push([text(unit.abbreviation === '' ? unit.name : `${unit.name} (${unit.abbreviation})`), text(locale === 'ar' ? 'وحدة / Unit' : 'Unit / وحدة')]);
  }
  for (const category of input.catalog.categories) {
    valueRows.push([text(category.name[locale] ?? category.name.ar), text(locale === 'ar' ? 'فئة / Category' : 'Category / فئة')]);
  }
  for (const tax of input.catalog.taxCategories) {
    valueRows.push([text(tax.name[locale] ?? tax.name.ar), text(locale === 'ar' ? 'فئة ضريبة / Tax category' : 'Tax category / فئة ضريبة')]);
  }

  // The columns block tells the shop which columns it must fill, in the same
  // order they appear on the first sheet.
  valueRows.push([]);
  valueRows.push([
    text(locale === 'ar' ? 'العمود / Column' : 'Column / العمود'),
    text(locale === 'ar' ? 'مطلوب؟ / Required' : 'Required? / مطلوب؟'),
  ]);
  for (const column of MENU_COLUMNS) {
    valueRows.push([
      text(headerTextFor(column, locale)),
      text(column.required ? (locale === 'ar' ? 'نعم / Yes' : 'Yes / نعم') : locale === 'ar' ? 'لا / No' : 'No / لا'),
    ]);
  }

  return [
    {
      name: MENU_SHEET_NAME,
      rightToLeft: locale === 'ar',
      headerRow: true,
      widths,
      rows: [headerRow, exampleRow],
    },
    {
      name: VALUES_SHEET_NAME,
      rightToLeft: locale === 'ar',
      headerRow: true,
      widths: { 0: 40, 1: 26 },
      rows: valueRows,
    },
  ];
}
