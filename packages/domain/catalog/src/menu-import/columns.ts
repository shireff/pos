/**
 * The menu sheet's columns, declared once.
 *
 * The template the shop downloads, the parser that reads it back, the accepted
 * values sheet and the error messages that name a column all come from this
 * table. That is the point: a column added here appears in the template, is
 * parsed, is documented in the second sheet and is named in a preview error
 * without anybody remembering to update four places. A test asserts the template
 * carries exactly these headers, so a drift is a red test rather than a shop
 * whose file does not import.
 */


/** The language a sheet is written in. */
export type MenuLocale = 'ar' | 'en';

/** The columns of the menu sheet, in the order they appear. */
export type MenuColumnKey =
  | 'productName'
  | 'variant'
  | 'itemCode'
  | 'barcode'
  | 'unit'
  | 'category'
  | 'taxCategory'
  | 'quantity'
  | 'salePrice'
  | 'purchasePrice'
  | 'lineTotal';

/** What kind of value a column holds. */
export type MenuColumnKind = 'text' | 'decimal' | 'money' | 'enum' | 'computed';

export interface MenuColumnSpec {
  readonly key: MenuColumnKey;
  /** Header text in both languages; the sheet carries both, joined by " / ". */
  readonly header: { readonly ar: string; readonly en: string };
  readonly kind: MenuColumnKind;
  /** Required columns are marked with a trailing asterisk in the header. */
  readonly required: boolean;
  /** Column width in characters, for the generated template. */
  readonly width: number;
  /** Value the example row carries, when the column has one. */
  readonly example: { readonly ar: string | number; readonly en: string | number } | null;
}

/**
 * The column table. Order matters: it is the sheet's order, and the line-total
 * formula is written against the quantity and purchase-price columns by index, so
 * moving a column moves the formula with it.
 */
export const MENU_COLUMNS: readonly MenuColumnSpec[] = [
  {
    key: 'productName',
    header: { ar: 'اسم الصنف', en: 'Product name' },
    kind: 'text',
    required: true,
    width: 34,
    example: { ar: 'شاي العروسة ٢٥٠ جم', en: 'El-Arousa tea 250 g' },
  },
  {
    key: 'variant',
    header: { ar: 'المقاس أو الوصف', en: 'Size or description' },
    kind: 'text',
    required: false,
    width: 22,
    example: { ar: 'كيس', en: 'Bag' },
  },
  {
    key: 'itemCode',
    header: { ar: 'كود الصنف', en: 'Item code' },
    kind: 'text',
    required: false,
    width: 14,
    example: { ar: '', en: '' },
  },
  {
    key: 'barcode',
    header: { ar: 'الباركود', en: 'Barcode' },
    kind: 'text',
    required: false,
    width: 18,
    example: { ar: '6221031001234', en: '6221031001234' },
  },
  {
    key: 'unit',
    header: { ar: 'الوحدة', en: 'Unit' },
    kind: 'enum',
    required: true,
    width: 12,
    example: { ar: 'قطعة', en: 'Piece' },
  },
  {
    key: 'category',
    header: { ar: 'الفئة', en: 'Category' },
    kind: 'enum',
    required: false,
    width: 18,
    example: { ar: 'بقالة', en: 'Groceries' },
  },
  {
    key: 'taxCategory',
    header: { ar: 'فئة الضريبة', en: 'Tax category' },
    kind: 'enum',
    required: false,
    width: 22,
    example: { ar: 'ضريبة القيمة المضافة ١٤٪', en: 'VAT 14%' },
  },
  {
    key: 'quantity',
    header: { ar: 'الكمية', en: 'Quantity' },
    kind: 'decimal',
    required: true,
    width: 10,
    example: { ar: 12, en: 12 },
  },
  {
    key: 'salePrice',
    header: { ar: 'سعر البيع', en: 'Sale price' },
    kind: 'money',
    required: true,
    width: 14,
    example: { ar: 25, en: 25 },
  },
  {
    key: 'purchasePrice',
    header: { ar: 'سعر الشراء للوحدة', en: 'Purchase price per unit' },
    kind: 'money',
    required: false,
    width: 18,
    example: { ar: 18.5, en: 18.5 },
  },
  {
    key: 'lineTotal',
    header: { ar: 'إجمالي السطر', en: 'Line total' },
    kind: 'computed',
    required: false,
    width: 14,
    example: { ar: 222, en: 222 },
  },
];

/** The header text a column carries in the sheet. */
export function headerText(column: MenuColumnSpec): string {
  return `${column.header.ar} / ${column.header.en}${column.required ? ' *' : ''}`;
}

/** The header text a column carries, in the shop's language first. */
export function headerTextFor(column: MenuColumnSpec, locale: MenuLocale): string {
  const [first, second] = locale === 'ar' ? [column.header.ar, column.header.en] : [column.header.en, column.header.ar];
  return `${first} / ${second}${column.required ? ' *' : ''}`;
}

/** Zero-based index of a column in the sheet. */
export function columnIndex(key: MenuColumnKey): number {
  const index = MENU_COLUMNS.findIndex((column) => column.key === key);
  if (index < 0) throw new Error(`MENU_COLUMNS has no column "${key}"`);
  return index;
}

/** Normalises a header cell for matching: case, spacing, the required mark and letter variants. */
function normalizeHeader(value: string): string {
  return value
    .replace(/[*\u066d]/g, ' ')
    .replace(/\u0640/g, '')
    .replace(/[\u0623\u0625\u0622]/g, '\u0627')
    .replace(/\u0649/g, '\u064a')
    .replace(/\u0629/g, '\u0647')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Finds the column a header cell names.
 *
 * A shop may translate, reorder or retitle a header; the importer only needs to
 * recognise it. Both languages are accepted, as is either side of the " / " pair,
 * so a sheet with a single-language header still imports.
 */
export function matchColumnHeader(value: string | number | boolean | null | undefined): MenuColumnSpec | null {
  if (value === null || value === undefined) return null;
  const text = normalizeHeader(String(value));
  if (text === '') return null;

  for (const column of MENU_COLUMNS) {
    const candidates = [column.header.ar, column.header.en, headerText(column), `${column.header.ar} ${column.header.en}`];
    for (const candidate of candidates) {
      if (text === normalizeHeader(candidate)) return column;
    }
    // A header that carries both languages joined by " / " (or a dash) matches on
    // either half, which is what a shop that edited one word produces.
    for (const part of text.split(/[/|-]/)) {
      const trimmed = part.trim();
      if (trimmed === '') continue;
      if (trimmed === normalizeHeader(column.header.ar)) return column;
      if (trimmed === normalizeHeader(column.header.en)) return column;
    }
  }
  return null;
}
