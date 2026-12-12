/**
 * Builders that turn business data into a `PrintDocument` (Printing.md §1).
 *
 * Builders live in the domain because the rules they encode are business rules:
 * which totals appear, in what order, what the footer says, and which digits are
 * used. Screens and renderers only choose *where* a document is printed, never
 * *what* it says.
 *
 * Labels are carried in the document rather than looked up from the UI
 * dictionary: printing runs offline and outside React (the thermal path has no
 * component tree), so a receipt must be able to name its own fields. Both
 * languages are defined here and selected by the document locale.
 */
import {
  buildFooter,
  buildTotals,
  checkInvoiceTotals,
  taxableBasePiasters,
  TotalsDoNotReconcileError,
  type TotalsInput,
  type TotalsProblem,
  directionForLocale,
  paperForKind,
  type CompanyIdentity,
  type DocumentKind,
  type PrintDocument,
  type PrintLineItem,
  type PrintLocale,
  type PrintMetaField,
  type PrintTableColumn,
  type PrintTableRow,
  type PrintTotalRow,
  type NumeralSystem,
} from './document';
import type { TenantPrintTemplate } from './template';

/** Field labels a printed document needs, per language. */
export interface PrintLabels {
  readonly subtotal: string;
  readonly discount: string;
  /** The amount the tax rate is applied to: subtotal minus discount. */
  readonly taxableBase: string;
  readonly tax: string;
  readonly grandTotal: string;
  readonly order: string;
  readonly date: string;
  readonly cashier: string;
  readonly taxRegistration: string;
  readonly thankYou: string;
  readonly receiptTitle: string;
  /** The neutral invoice title: what the page says when the shop is not linked. */
  readonly invoiceTitle: string;
  /** The title a linked tenant earns: it may only appear when it is true. */
  readonly taxInvoiceTitle: string;
  readonly reportTitle: string;
  readonly qty: string;
  readonly unitPrice: string;
  readonly lineTotal: string;
  readonly item: string;
  readonly period: string;
  /** Printed beside an exempt line: "معفى من الضريبة" / "Exempt from tax". */
  readonly exemptStatement: string;
  /** Printed beside a zero-rated line: the tax line stays, at zero. */
  readonly zeroRatedStatement: string;
}

/** Arabic field labels — the product default (Design System.md typography). */
export const AR_PRINT_LABELS: PrintLabels = {
  subtotal: 'المجموع',
  discount: 'الخصم',
  taxableBase: 'الوعاء الخاضع للضريبة',
  tax: 'الضريبة',
  grandTotal: 'الإجمالي',
  order: 'رقم الطلب',
  date: 'التاريخ',
  cashier: 'الكاشير',
  taxRegistration: 'الرقم الضريبي',
  thankYou: 'شكراً لتعاملكم معنا',
  receiptTitle: 'فاتورة',
  invoiceTitle: 'فاتورة',
  taxInvoiceTitle: 'فاتورة ضريبية',
  reportTitle: 'تقرير',
  qty: 'الكمية',
  unitPrice: 'السعر',
  lineTotal: 'الإجمالي',
  item: 'الصنف',
  period: 'الفترة',
  exemptStatement: 'معفى من الضريبة',
  zeroRatedStatement: 'خاضع للضريبة بنسبة صفر',
};

/** English field labels, for shops that print in English. */
export const EN_PRINT_LABELS: PrintLabels = {
  subtotal: 'Subtotal',
  discount: 'Discount',
  taxableBase: 'Taxable amount',
  tax: 'Tax',
  grandTotal: 'TOTAL',
  order: 'Order',
  date: 'Date',
  cashier: 'Cashier',
  taxRegistration: 'Tax Reg. No.',
  thankYou: 'Thank you for your business',
  receiptTitle: 'Receipt',
  invoiceTitle: 'Invoice',
  taxInvoiceTitle: 'Tax Invoice',
  reportTitle: 'Report',
  qty: 'Qty',
  unitPrice: 'Price',
  lineTotal: 'Total',
  item: 'Item',
  period: 'Period',
  exemptStatement: 'Exempt from tax',
  zeroRatedStatement: 'Zero-rated',
};

/** Labels for a locale. */
export function labelsFor(locale: PrintLocale): PrintLabels {
  return locale === 'ar' ? AR_PRINT_LABELS : EN_PRINT_LABELS;
}

/** One sold line as the sale recorded it, in piasters. */
export interface ReceiptSourceLine {
  readonly name: string;
  readonly qty: number;
  readonly unitPricePiasters: number;
  readonly lineTotalPiasters: number;
  readonly sku?: string;
  /**
  /**
   * True when the line is exempt from tax. An exempt line is legitimate inside a
   * taxed invoice, but it must not sit inside the amount the rate is applied to
   * (Printing.md §1.4).
   */
  readonly taxExempt?: boolean;
  /**
   * The exemption the sale recorded, with the provision behind it.
   *
   * The caller passes the recorded facts, not a sentence: the wording and its
   * language belong to the document, so the receipt and the A4 invoice cannot
   * end up saying different things about the same line. When this is set,
   * `taxExempt` is implied, so a caller that has the full record does not have
   * to set both.
   */
  readonly taxExemption?: {
    readonly treatment: 'exempt' | 'zero_rated';
    /** The schedule entry, e.g. "البند 19 من قائمة السلع والخدمات المعفاة…". */
    readonly provision: string;
  } | null;
}

/** The sale data a receipt needs. Mapped from the sales Order by the caller. */
export interface ReceiptSource {
  readonly orderId: string;
  readonly lines: readonly ReceiptSourceLine[];
  readonly subtotalPiasters: number;
  readonly discountPiasters?: number;
  readonly taxPiasters?: number;
  readonly grandTotalPiasters: number;
  readonly cashierId?: string;
  /** ISO-8601 instant the sale completed. */
  readonly createdAt: string;
}

/** Shared inputs for every builder. */
export interface DocumentContext {
  readonly company: CompanyIdentity;
  readonly locale: PrintLocale;
  readonly numerals: NumeralSystem;
  readonly currencyCode: string;
  readonly timeZone: string;
  /** Overrides the default labels (used by tests and by custom footers). */
  readonly labels?: PrintLabels;
  /**
   * True when this branch is genuinely linked to a tax authority and e-invoicing
   * is on, resolved from `zatca.e_invoicing.enabled` through the settings system.
   * The document title follows it: an unlinked shop must not tell a customer it
   * issued a tax invoice, and the rule is on the linkage rather than on the name
   * of one authority, so the same condition holds when ETA wiring lands.
   */
  readonly eInvoicingEnabled?: boolean;
  /**
   * The tenant's configured VAT rate. When present the totals check can name a
   * wrong tax figure instead of reporting that the total does not add up. It is
   * a setting, never a value read off a screen.
   */
  readonly vatRatePercent?: number;
  /**
   * The tenant's own layout for this document. The builder puts it on the
   * document, so every renderer — thermal, paper, PDF, the editor's preview —
   * prints the owner's layout without being told about it separately.
   */
  readonly template?: TenantPrintTemplate;
}

/** A line carries no tax either because the sale exempted it or because it is zero-rated. */
function lineCarriesNoTax(line: ReceiptSourceLine): boolean {
  return line.taxExempt === true || line.taxExemption != null;
}

/**
 * The statement printed under a line, in the document's language.
 *
 * Built here rather than by the caller so the receipt and the invoice cannot
 * word the same exemption differently.
 */
function taxStatementFor(
  line: ReceiptSourceLine,
  labels: PrintLabels,
): { taxTreatment: 'exempt' | 'zero_rated'; taxStatement: string } | Record<string, never> {
  if (!line.taxExemption) return {};
  const prefix =
    line.taxExemption.treatment === 'zero_rated' ? labels.zeroRatedStatement : labels.exemptStatement;
  return {
    taxTreatment: line.taxExemption.treatment,
    taxStatement: `${prefix} — ${line.taxExemption.provision}`,
  };
}

function documentId(kind: DocumentKind, reference: string, issuedAt: string): string {
  // Deterministic: the same sale printed twice yields the same id, so a reprint
  // is recognisable as a reprint rather than a new document.
  return `${kind}:${reference}:${issuedAt}`;
}

function footerNotes(context: DocumentContext): string[] {
  const notes: string[] = [];
  if (context.company.taxRegistrationNumber) {
    const labels = context.labels ?? labelsFor(context.locale);
    notes.push(`${labels.taxRegistration}: ${context.company.taxRegistrationNumber}`);
  }
  return notes;
}

/**
 * Builds the 80mm thermal receipt. The receipt carries only what fits 48
 * monospace columns: shop, branch, order, items, totals, and the closing line.
 */
function receiptDocumentUnchecked(source: ReceiptSource, context: DocumentContext): PrintDocument {
  const labels = context.labels ?? labelsFor(context.locale);
  const items: PrintLineItem[] = source.lines.map((line) => ({
    name: line.name,
    qty: line.qty,
    unitPricePiasters: line.unitPricePiasters,
    lineTotalPiasters: line.lineTotalPiasters,
    sku: line.sku,
    ...taxStatementFor(line, labels),
  }));
  const meta: PrintMetaField[] = [
    { key: 'order', label: labels.order, value: source.orderId },
    // filled by the renderer from issuedAt so digits follow `numerals`
    { key: 'date', label: labels.date, value: '' },
  ];
  if (source.cashierId) meta.push({ key: 'cashier', label: labels.cashier, value: source.cashierId });

  return {
    id: documentId('receipt-80mm', source.orderId, source.createdAt),
    kind: 'receipt-80mm',
    paper: paperForKind('receipt-80mm'),
    direction: directionForLocale(context.locale),
    locale: context.locale,
    numerals: context.numerals,
    currencyCode: context.currencyCode,
    company: context.company,
    title: labels.receiptTitle,
    reference: source.orderId,
    issuedAt: source.createdAt,
    timeZone: context.timeZone,
    meta,
    body: {
      type: 'items',
      items,
      totals: buildTotals({
        subtotalPiasters: source.subtotalPiasters,
        discountPiasters: source.discountPiasters,
        taxableBasePiasters: taxableBasePiasters({ ...totalsInput(source, context) }),
        taxPiasters: source.taxPiasters,
        grandTotalPiasters: source.grandTotalPiasters,
        labels,
      }),
    },
    ...(context.template ? { layout: context.template } : {}),
    footer: buildFooter({
      company: context.company,
      notes: footerNotes(context),
      closing: labels.thankYou,
    }),
  };
}

/**
 * Builds a tax invoice for A4 or A5. Same sale as the receipt, on paper with
 * room for the customer's details and the tax registration block, so the two
 * documents cannot drift apart.
 */
function invoiceDocumentUnchecked(
  source: ReceiptSource,
  context: DocumentContext,
  paper: 'A4' | 'A5',
): PrintDocument {
  const labels = context.labels ?? labelsFor(context.locale);
  const kind: DocumentKind = paper === 'A4' ? 'invoice-a4' : 'invoice-a5';
  const meta: PrintMetaField[] = [
    { key: 'order', label: labels.order, value: source.orderId },
    { key: 'date', label: labels.date, value: '' },
  ];
  if (source.cashierId) meta.push({ key: 'cashier', label: labels.cashier, value: source.cashierId });

  return {
    id: documentId(kind, source.orderId, source.createdAt),
    kind,
    paper: paperForKind(kind),
    direction: directionForLocale(context.locale),
    locale: context.locale,
    numerals: context.numerals,
    currencyCode: context.currencyCode,
    company: context.company,
    title: context.eInvoicingEnabled === true ? labels.taxInvoiceTitle : labels.invoiceTitle,
    reference: source.orderId,
    issuedAt: source.createdAt,
    timeZone: context.timeZone,
    meta,
    body: {
      type: 'items',
      items: source.lines.map((line) => ({
        name: line.name,
        qty: line.qty,
        unitPricePiasters: line.unitPricePiasters,
        lineTotalPiasters: line.lineTotalPiasters,
        sku: line.sku,
        ...taxStatementFor(line, labels),
      })),
      totals: buildTotals({
        subtotalPiasters: source.subtotalPiasters,
        discountPiasters: source.discountPiasters,
        taxableBasePiasters: taxableBasePiasters({ ...totalsInput(source, context) }),
        taxPiasters: source.taxPiasters,
        grandTotalPiasters: source.grandTotalPiasters,
        labels,
      }),
    },
    ...(context.template ? { layout: context.template } : {}),
    footer: buildFooter({
      company: context.company,
      notes: footerNotes(context),
      closing: labels.thankYou,
    }),
  };
}

/** One row of a report as the report use case produced it. */
export interface ReportSourceRow {
  readonly cells: Readonly<Record<string, string>>;
}

/** The report data a printable report needs. */
export interface ReportSource {
  /** Stable id of the report run (report type + period). */
  readonly reportId: string;
  readonly title: string;
  /** Human-readable period, e.g. "2026-12-01 → 2026-12-12". */
  readonly period: string;
  readonly columns: readonly PrintTableColumn[];
  readonly rows: readonly ReportSourceRow[];
  readonly totals?: readonly PrintTotalRow[];
  readonly generatedAt: string;
}

/**
 * Builds a printable report. Reports are tabular rather than itemised, which is
 * why the document model has a `table` body: the same header/footer rules apply
 * to a daily-sales report and to a receipt.
 */
export function buildReportDocument(source: ReportSource, context: DocumentContext): PrintDocument {
  const labels = context.labels ?? labelsFor(context.locale);
  const rows: PrintTableRow[] = source.rows.map((row) => row.cells);
  return {
    id: documentId('report', source.reportId, source.generatedAt),
    kind: 'report',
    paper: paperForKind('report'),
    direction: directionForLocale(context.locale),
    locale: context.locale,
    numerals: context.numerals,
    currencyCode: context.currencyCode,
    company: context.company,
    title: source.title,
    reference: source.period,
    issuedAt: source.generatedAt,
    timeZone: context.timeZone,
    meta: [
      { key: 'period', label: labels.period, value: source.period },
      { key: 'date', label: labels.date, value: '' },
    ],
    body: {
      type: 'table',
      columns: source.columns,
      rows,
      totals: source.totals,
    },
    ...(context.template ? { layout: context.template } : {}),
    footer: buildFooter({ company: context.company, notes: footerNotes(context) }),
  };
}

/**
 * What a builder returns when the sale's figures cannot produce a document.
 *
 * The print lane needs this shape rather than an exception: a sale whose totals
 * disagree is an ordinary state at the counter, and the register has to keep the
 * sale open, show the cashier what is wrong and let them fix it. Building a
 * document is pure, so a failed check leaves the sale and the basket exactly as
 * they were, and nothing has been rendered, sent or printed.
 */
export type DocumentBuildResult =
  | { readonly ok: true; readonly document: PrintDocument }
  | { readonly ok: false; readonly problem: TotalsProblem };

/** The figures and the tenant's rate, in the shape the check takes. */
function totalsInput(source: ReceiptSource, context: DocumentContext): TotalsInput {
  const exemptLineTotalPiasters = source.lines
    .filter((line) => lineCarriesNoTax(line))
    .reduce((total, line) => total + line.lineTotalPiasters, 0);
  return {
    subtotalPiasters: source.subtotalPiasters,
    discountPiasters: source.discountPiasters,
    taxPiasters: source.taxPiasters,
    grandTotalPiasters: source.grandTotalPiasters,
    vatRatePercent: context.vatRatePercent,
    exemptLineTotalPiasters,
  };
}

/** Builds a receipt, or reports why it cannot be issued. Never throws. */
export function tryBuildReceiptDocument(source: ReceiptSource, context: DocumentContext): DocumentBuildResult {
  const check = checkInvoiceTotals(totalsInput(source, context));
  if (!check.ok) return { ok: false, problem: check.problem };
  return { ok: true, document: receiptDocumentUnchecked(source, context) };
}

/** Builds an A4/A5 invoice, or reports why it cannot be issued. Never throws. */
export function tryBuildInvoiceDocument(
  source: ReceiptSource,
  context: DocumentContext,
  paper: 'A4' | 'A5' = 'A4',
): DocumentBuildResult {
  const check = checkInvoiceTotals(totalsInput(source, context));
  if (!check.ok) return { ok: false, problem: check.problem };
  return { ok: true, document: invoiceDocumentUnchecked(source, context, paper) };
}

/**
 * The fail-fast forms, for callers that cannot continue without a document. They
 * throw a structured error carrying the same problem the check would have
 * returned, so a caller that catches it still gets the code, the figures and both
 * languages.
 */
export function buildReceiptDocument(source: ReceiptSource, context: DocumentContext): PrintDocument {
  const result = tryBuildReceiptDocument(source, context);
  if (!result.ok) throw new TotalsDoNotReconcileError(result.problem);
  return result.document;
}

export function buildInvoiceDocument(
  source: ReceiptSource,
  context: DocumentContext,
  paper: 'A4' | 'A5' = 'A4',
): PrintDocument {
  const result = tryBuildInvoiceDocument(source, context, paper);
  if (!result.ok) throw new TotalsDoNotReconcileError(result.problem);
  return result.document;
}
