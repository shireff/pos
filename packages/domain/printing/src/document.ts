/**
 * The single printable-document model (Hardware.md §2, Printing.md §1).
 *
 * Every print path in the system — the 80mm thermal receipt, the A4 and A5
 * invoices, the code-generated PDF and the on-screen digital receipt — is
 * rendered from a `PrintDocument` and nothing else. No screen builds its own
 * receipt markup and no renderer invents its own fields: adding a field here
 * makes it available to every output, and a renderer that cannot represent a
 * field must say so rather than silently drop it.
 *
 * The model is language-agnostic in the sense Hardware.md §2 requires: it holds
 * text in logical (typing) order with a declared direction, and never carries
 * presentation-form glyphs, code-page bytes or per-printer commands. Shaping and
 * bidi are the renderer's job (see packages/infrastructure/printing).
 */

/** The four printable outputs the product supports. */
export type DocumentKind = 'receipt-80mm' | 'invoice-a4' | 'invoice-a5' | 'report';

/** Paper each document kind is designed for. */
export type PaperSize = '80mm' | 'A4' | 'A5';

/** Paragraph direction of the document. Arabic documents are RTL. */
export type PrintDirection = 'rtl' | 'ltr';

/** Locale a document is written in. Arabic is the product default. */
export type PrintLocale = 'ar' | 'en';

/**
 * Which digit shapes to print. Egyptian shops commonly print Arabic-Indic
 * digits (٠١٢…) on Arabic receipts but Latin digits (012…) on tax documents;
 * both are legitimate, so the choice is explicit and per branch.
 */
export type NumeralSystem = 'arabic-indic' | 'latin';

/** The company, branch and licence identity printed in the header/footer. */
export interface CompanyIdentity {
  /** Trading name of the company (companies.name). */
  readonly companyName: string;
  /**
   * Licence holder name (the licensed tenant, LicenseKey owner). Printed under
   * the company name when it differs from it; omitted when absent rather than
   * printed empty. Falls back to `companyName` for single-name shops.
   */
  readonly licenseName?: string;
  /** Branch name (branches.name). */
  readonly branchName: string;
  /** Branch street address (branches.address). */
  readonly branchAddress?: string;
  /** Branch phone, printed so a customer can call the shop back. */
  readonly phone?: string;
  /** Egyptian tax registration number (ETA reference) for the footer. */
  readonly taxRegistrationNumber?: string;
}

/** One sold line on a receipt or invoice. */
export interface PrintLineItem {
  /** Product name in logical order. */
  readonly name: string;
  /** Quantity sold, in the product's own unit. */
  readonly qty: number;
  /** Unit price in piasters (the system's money unit — never a float EGP). */
  readonly unitPricePiasters: number;
  /** Line total in piasters, after the line's own discount. */
  readonly lineTotalPiasters: number;
  /** Optional SKU/barcode, printed small under the name when the paper allows. */
  readonly sku?: string;
}

/** A money row in the totals block. */
export interface PrintTotalRow {
  readonly kind: 'subtotal' | 'discount' | 'tax' | 'grand-total' | 'other';
  /** Already-translated label, e.g. "الإجمالي". */
  readonly label: string;
  readonly valuePiasters: number;
  /** True when the value is a deduction and should print with a minus sign. */
  readonly isDeduction?: boolean;
}

/** A column of a tabular (report) body. */
export interface PrintTableColumn {
  readonly key: string;
  /** Already-translated header label. */
  readonly label: string;
  /** Share of the available width; normalised by the renderer. */
  readonly weight: number;
  readonly align?: 'start' | 'end';
}

/** A tabular body row, keyed by column key so a missing cell is explicit. */
export type PrintTableRow = Readonly<Record<string, string>>;

/** The document body. One of these three shapes covers every printable output. */
export type PrintBody =
  | { readonly type: 'items'; readonly items: readonly PrintLineItem[]; readonly totals: readonly PrintTotalRow[] }
  | {
      readonly type: 'table';
      readonly columns: readonly PrintTableColumn[];
      readonly rows: readonly PrintTableRow[];
      readonly totals?: readonly PrintTotalRow[];
    }
  | { readonly type: 'text'; readonly paragraphs: readonly string[] };

/** A label/value pair in the document header block (order no, date, cashier…). */
export interface PrintMetaField {
  readonly label: string;
  readonly value: string;
}

/** Everything below the totals. */
export interface PrintFooter {
  /** Free-text notes (return policy, warranty). */
  readonly notes: readonly string[];
  /** Closing line, e.g. "شكراً لتعاملكم معنا". */
  readonly closing?: string;
  /**
   * Licensing line printed last: the licence holder. Kept in the model so the
   * footer is identical across paper sizes instead of being re-typed per screen.
   */
  readonly licenseLine?: string;
}

/**
 * A complete printable document. Immutable: builders return a new document and
 * renderers never mutate it, so the same instance can be rendered to several
 * outputs (thermal + PDF fallback) with identical content.
 */
export interface PrintDocument {
  /** Stable document id, used for logging and for the PDF filename. */
  readonly id: string;
  readonly kind: DocumentKind;
  readonly paper: PaperSize;
  readonly direction: PrintDirection;
  readonly locale: PrintLocale;
  readonly numerals: NumeralSystem;
  /** ISO-4217 code of the money in this document, e.g. "EGP". */
  readonly currencyCode: string;
  readonly company: CompanyIdentity;
  /** Document title, e.g. "فاتورة ضريبية" or "تقرير المبيعات اليومي". */
  readonly title: string;
  /** Reference printed under the title (order number, report period). */
  readonly reference?: string;
  /** Issue instant, ISO-8601 with offset. */
  readonly issuedAt: string;
  /** IANA timezone used to format `issuedAt` for print. */
  readonly timeZone: string;
  readonly meta: readonly PrintMetaField[];
  readonly body: PrintBody;
  readonly footer: PrintFooter;
}

/** Direction implied by a locale. Arabic is RTL; every other locale is LTR. */
export function directionForLocale(locale: PrintLocale): PrintDirection {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

/** Paper implied by a document kind. */
export function paperForKind(kind: DocumentKind): PaperSize {
  switch (kind) {
    case 'receipt-80mm':
      return '80mm';
    case 'invoice-a4':
      return 'A4';
    case 'invoice-a5':
      return 'A5';
    case 'report':
      return 'A4';
  }
}

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

/**
 * Rewrites ASCII digits to Arabic-Indic digits. Only the digit characters
 * change: the decimal separator, thousands separator and sign are left alone,
 * because a receipt total reads ١٢٣٫٤٥ with the same separators as 123.45 in
 * Egyptian practice and swapping them would change the number's meaning.
 */
export function toArabicIndicDigits(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x30 && code <= 0x39) out += ARABIC_INDIC_DIGITS[code - 0x30];
    else out += ch;
  }
  return out;
}

/** Applies the document's numeral system to an already-formatted numeric string. */
export function applyNumerals(value: string, numerals: NumeralSystem): string {
  return numerals === 'arabic-indic' ? toArabicIndicDigits(value) : value;
}

/**
 * Formats piasters as a grouped decimal string with two fraction digits, e.g.
 * 1234567 → "12,345.67". Integer arithmetic on the piaster value keeps the
 * cents exact; no float division is used to produce the digits.
 *
 * With Arabic-Indic digits the separators switch too: the Arabic decimal
 * separator ٫ (U+066B) and thousands separator ٬ (U+066C), which are the
 * characters that belong with ٠١٢… digits. Mixing them with a Latin '.' would
 * print a number a reader has to re-interpret.
 */
export function formatAmount(piasters: number, numerals: NumeralSystem = 'latin'): string {
  if (!Number.isFinite(piasters)) throw new Error('formatAmount: value must be finite');
  const negative = piasters < 0;
  const abs = Math.abs(Math.trunc(piasters));
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;
  const arabic = numerals === 'arabic-indic';
  const grouping = arabic ? '\u066c' : ',';
  const decimal = arabic ? '\u066b' : '.';
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, grouping);
  const text = `${negative ? '-' : ''}${grouped}${decimal}${String(cents).padStart(2, '0')}`;
  return applyNumerals(text, numerals);
}

/** Formats a money value with its currency code, e.g. "12,345.67 EGP". */
export function formatMoney(
  piasters: number,
  currencyCode: string,
  numerals: NumeralSystem = 'latin',
): string {
  return `${formatAmount(piasters, numerals)} ${currencyCode}`;
}

/**
 * Formats an instant as DD/MM/YYYY HH:mm in the document's timezone.
 *
 * Built from `formatToParts` rather than a locale string so the output does not
 * depend on the host's ICU data or locale: the same instant always prints the
 * same digits on every device, which is what a reprinted receipt needs.
 */
export function formatDocumentDateTime(
  issuedAt: string,
  timeZone: string,
  numerals: NumeralSystem = 'latin',
): string {
  const date = new Date(issuedAt);
  if (Number.isNaN(date.getTime())) throw new Error(`formatDocumentDateTime: invalid instant "${issuedAt}"`);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  const text = `${pick('day')}/${pick('month')}/${pick('year')} ${pick('hour')}:${pick('minute')}`;
  return applyNumerals(text, numerals);
}

/**
 * Builds the totals block in print order: subtotal, deductions, additions, then
 * the grand total. Rows with a zero value are dropped so a receipt without a
 * discount does not print an empty "Discount: 0.00" line, and the grand total is
 * always last.
 */
export function buildTotals(input: {
  subtotalPiasters: number;
  discountPiasters?: number;
  taxPiasters?: number;
  grandTotalPiasters: number;
  labels: { subtotal: string; discount: string; tax: string; grandTotal: string };
  extra?: readonly PrintTotalRow[];
}): PrintTotalRow[] {
  const rows: PrintTotalRow[] = [
    { kind: 'subtotal', label: input.labels.subtotal, valuePiasters: input.subtotalPiasters },
  ];
  if (input.discountPiasters && input.discountPiasters > 0) {
    rows.push({
      kind: 'discount',
      label: input.labels.discount,
      valuePiasters: input.discountPiasters,
      isDeduction: true,
    });
  }
  if (input.taxPiasters && input.taxPiasters > 0) {
    rows.push({ kind: 'tax', label: input.labels.tax, valuePiasters: input.taxPiasters });
  }
  for (const row of input.extra ?? []) rows.push(row);
  rows.push({ kind: 'grand-total', label: input.labels.grandTotal, valuePiasters: input.grandTotalPiasters });
  return rows;
}

/** Footer text for a document, including the licensing line when one exists. */
export function buildFooter(input: {
  company: CompanyIdentity;
  notes?: readonly string[];
  closing?: string;
}): PrintFooter {
  const licenseLine = input.company.licenseName
    ? input.company.licenseName
    : undefined;
  return {
    notes: input.notes ?? [],
    closing: input.closing,
    licenseLine,
  };
}
