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
  type LocalizedText,
  type TotalsInput,
  type TotalsProblem,
  directionForLocale,
  formatDocumentDateTime,
  formatMoney,
  paperForKind,
  type CompanyIdentity,
  type DocumentKind,
  type PrintDocument,
  type PrintLineItem,
  type PrintLocale,
  type PrintMetaField,
  type PrintPaymentLine,
  type PrintTableColumn,
  type PrintTableRow,
  type PrintTotalRow,
  type NumeralSystem,
} from './document';
import type { BuyerIdentity, InvoiceKind, PostalAddress } from '@packages/domain-tax';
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
  /** The customer the sale was recorded against; absent on an anonymous sale. */
  readonly customer: string;
  /**
   * The table a restaurant's bill was for. Optional, so a document built by a
   * shop that has no tables — and every existing caller — is unchanged.
   */
  readonly table?: string;
  /** The heading over a shop's own notes: return policy, warranty, delivery. */
  readonly notes: string;
  /** The heading over the payment block on a sheet. */
  readonly paymentDetails: string;
  /** Cash the customer handed over, and what came back. */
  readonly tendered: string;
  readonly change: string;
  readonly taxRegistration: string;
  /** The buyer's registered identity, printed on a standard tax invoice. */
  readonly buyerName: string;
  readonly buyerTaxNumber: string;
  readonly buyerRegister: string;
  readonly buyerNationalId: string;
  readonly buyerAddress: string;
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
  /** A return receipt says what came back and what was refunded, not what was sold. */
  readonly returnTitle: string;
  readonly refundTotal: string;
  readonly refundMethod: string;
  readonly returnReason: string;
  readonly originalOrder: string;
  readonly approvedBy: string;
  readonly notApproved: string;
  /** A price offered to a customer: never a fiscal document, never called one. */
  readonly quotationTitle: string;
  readonly quotationNumber: string;
  /** The day the offer stops standing, printed on every quotation. */
  readonly validUntil: string;
  /** Printed when the offer has run out, so the paper says so itself. */
  readonly quotationExpired: string;
  /** Printed beside an exempt line: "معفى من الضريبة" / "Exempt from tax". */
  readonly exemptStatement: string;
  /** Printed beside a zero-rated line: the tax line stays, at zero. */
  readonly zeroRatedStatement: string;
  /**
   * The caption under the fiscal code. Plain, by design: it says what the shape
   * is and claims nothing about it, because the claim is the fiscal lane's.
   */
  readonly qrCaption: string;
}

/** Arabic field labels — the product default (Design System.md typography). */
export const AR_PRINT_LABELS: PrintLabels = {
  subtotal: 'المجموع',
  discount: 'الخصم',
  taxableBase: 'الوعاء الخاضع للضريبة',
  tax: 'الضريبة',
  grandTotal: 'الإجمالي',
  order: 'رقم الفاتورة',
  date: 'التاريخ',
  cashier: 'الكاشير',
  customer: 'العميل',
  table: 'الترابيزة',
  notes: 'ملاحظات',
  paymentDetails: 'بيانات الدفع',
  tendered: 'المدفوع',
  change: 'الباقي',
  taxRegistration: 'الرقم الضريبي',
  buyerName: 'اسم المشتري',
  buyerTaxNumber: 'الرقم الضريبي للمشتري',
  buyerRegister: 'السجل التجاري',
  buyerNationalId: 'الرقم القومي للمشتري',
  buyerAddress: 'عنوان المشتري',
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
  qrCaption: 'رمز الاستجابة السريعة',
  returnTitle: 'إشعار مرتجع',
  refundTotal: 'المبلغ المسترد',
  refundMethod: 'طريقة الاسترداد',
  returnReason: 'سبب الإرجاع',
  originalOrder: 'الفاتورة الأصلية',
  approvedBy: 'اعتمد بواسطة',
  notApproved: 'لم تتم الموافقة على هذا المرتجع بعد',
  quotationTitle: 'عرض سعر',
  quotationNumber: 'رقم العرض',
  validUntil: 'صالح حتى',
  quotationExpired: 'انتهت صلاحية هذا العرض',
};

/** English field labels, for shops that print in English. */
export const EN_PRINT_LABELS: PrintLabels = {
  subtotal: 'Subtotal',
  discount: 'Discount',
  taxableBase: 'Taxable amount',
  tax: 'Tax',
  grandTotal: 'TOTAL',
  order: 'Invoice number',
  date: 'Date',
  cashier: 'Cashier',
  customer: 'Customer',
  table: 'Table',
  notes: 'Notes',
  paymentDetails: 'Payment details',
  tendered: 'Paid',
  change: 'Change',
  taxRegistration: 'Tax Reg. No.',
  buyerName: 'Buyer name',
  buyerTaxNumber: 'Buyer tax no.',
  buyerRegister: 'Commercial register',
  buyerNationalId: 'Buyer national ID',
  buyerAddress: 'Buyer address',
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
  qrCaption: 'QR code',
  returnTitle: 'Return Receipt',
  refundTotal: 'Refunded',
  refundMethod: 'Refund method',
  returnReason: 'Reason',
  originalOrder: 'Original invoice',
  approvedBy: 'Approved by',
  notApproved: 'This return has not been approved yet',
  quotationTitle: 'Quotation',
  quotationNumber: 'Quotation number',
  validUntil: 'Valid until',
  quotationExpired: 'This quotation has expired',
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
  /**
   * The number the customer reads, from the shop's own series.
   *
   * The sale takes this number at completion, so a till that never shows one
   * still prints one: the paper says "الطلب: INV-2026-0001" rather than the
   * internal id, and a reprint months later says the same thing. Absent on sales
   * written before the series existed, which keep printing their order id.
   */
  readonly invoiceNumber?: string | null;
  readonly lines: readonly ReceiptSourceLine[];
  readonly subtotalPiasters: number;
  readonly discountPiasters?: number;
  readonly taxPiasters?: number;
  readonly grandTotalPiasters: number;
  readonly cashierId?: string;
  /**
   * The customer's name, when the sale was recorded against one. Carried from the
   * order's own customer, never a placeholder: a shop that records a customer
   * expects the name on the invoice, and an anonymous sale prints without it.
   */
  readonly customerName?: string;
  /**
   * The table the guests sat at, when the sale was rung at one.
   *
   * Copied from the sale's own record at the close, so a reprint months later
   * names the table the bill was for rather than the floor plan as it stands.
   * Absent on a counter sale, which prints exactly as it did before.
   */
  readonly tableName?: string;
  /**
   * How the customer paid, one entry per tender, already labelled in the
   * document's language ("نقدي", "بطاقة"). A split tender passes one entry per
   * method; a single payment passes one.
   */
  readonly payments?: readonly { readonly methodLabel: string; readonly amountPiasters: number }[];
  /** Cash the customer handed over. Over-tender is allowed on cash only. */
  readonly tenderedPiasters?: number;
  /** Change handed back; omitted or zero prints no change line. */
  readonly changePiasters?: number;
  /**
   * How the sale was issued. A standard tax invoice names the buyer; a
   * simplified one prints exactly as it did before the buyer block existed.
   */
  readonly invoiceKind?: InvoiceKind;
  /**
   * The buyer's registered identity, as the sale recorded it at issue time.
   *
   * Carried on the source rather than looked up: the document printed today must
   * name the buyer as they were today, not as the customer record reads after an
   * edit. Absent on an anonymous sale, and never filled with a placeholder.
   */
  readonly buyer?: BuyerIdentity | null;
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
  /**
   * The shop's own notes, in the document's language: return policy, warranty,
   * delivery. Printed under a "Notes" heading on a sheet and in the footer on
   * thermal paper. Empty rather than absent when the shop has written none.
   */
  readonly notes?: readonly string[];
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

function footerNotes(context: DocumentContext, extra: readonly string[] = []): string[] {
  const notes: string[] = [...(context.notes ?? []), ...extra];
  if (context.company.taxRegistrationNumber) {
    const labels = context.labels ?? labelsFor(context.locale);
    notes.push(`${labels.taxRegistration}: ${context.company.taxRegistrationNumber}`);
  }
  return notes;
}

/**
 * The buyer's address as one printable line, in the document's language order.
 *
 * Empty parts are dropped rather than printed as gaps: an invoice with a
 * dangling comma where a building number should be is worse than one that omits
 * a part the shop did not record.
 */
function formatBuyerAddress(address: PostalAddress | null | undefined, locale: PrintLocale): string {
  if (!address) return '';
  const parts = [
    address.buildingNumber,
    address.street,
    address.district,
    address.governorate,
    address.city,
    address.postalCode,
    address.countryCode,
  ]
    .map((part) => (part ?? '').trim())
    .filter((part) => part !== '');
  return parts.join(locale === 'ar' ? '، ' : ', ');
}

/**
 * The buyer's registered identity, as rows under the document's own details.
 *
 * Only a standard tax invoice names the buyer, and only what the sale recorded
 * is printed: a missing tax number is a row that does not exist, never a blank
 * or a dash, because a placeholder on a fiscal document reads as a number the
 * shop failed to fill in.
 */
function buyerMetaFields(
  source: ReceiptSource,
  context: DocumentContext,
  labels: PrintLabels,
): PrintMetaField[] {
  if (source.invoiceKind !== 'standard') return [];
  const buyer = source.buyer;
  if (!buyer) return [];
  const rows: PrintMetaField[] = [];
  const push = (key: string, label: string, value: string | null | undefined): void => {
    const trimmed = (value ?? '').trim();
    if (trimmed !== '') rows.push({ key, label, value: trimmed });
  };
  push('buyer-name', labels.buyerName, buyer.name);
  push('buyer-tax-number', labels.buyerTaxNumber, buyer.taxRegistrationNumber);
  push('buyer-register', labels.buyerRegister, buyer.commercialRegisterNumber);
  push('buyer-national-id', labels.buyerNationalId, buyer.nationalId);
  push('buyer-address', labels.buyerAddress, formatBuyerAddress(buyer.address, context.locale));
  return rows;
}

/**
 * The payment block for a sale: one line per tender, then what was handed over
 * and what came back.
 *
 * A customer who paid the exact total gets no tendered/change pair, because
 * there is nothing to reconcile and two identical figures read as an error.
 */
function paymentLines(source: ReceiptSource, context: DocumentContext, labels: PrintLabels): PrintPaymentLine[] {
  const money = (piasters: number): string => formatMoney(piasters, context.currencyCode, context.numerals);
  const lines: PrintPaymentLine[] = [];
  for (const payment of source.payments ?? []) {
    lines.push({ key: 'method', label: payment.methodLabel, value: money(payment.amountPiasters) });
  }
  const tendered = source.tenderedPiasters;
  const change = source.changePiasters ?? 0;
  if (tendered !== undefined && (tendered !== source.grandTotalPiasters || change > 0)) {
    lines.push({ key: 'tendered', label: labels.tendered, value: money(tendered) });
  }
  if (change > 0) lines.push({ key: 'change', label: labels.change, value: money(change) });
  return lines;
}

/**
 * What the document calls this sale: the shop's number when the sale has one, the
 * order id otherwise. One helper, so the receipt and the sheet never disagree
 * about which number the customer is holding.
 */
function documentReference(source: ReceiptSource): string {
  const number = source.invoiceNumber?.trim();
  return number && number.length > 0 ? number : source.orderId;
}

/** The payment lines, as a spreadable document field, so an absent block stays absent. */
function paymentBlock(
  source: ReceiptSource,
  context: DocumentContext,
  labels: PrintLabels,
): { payment?: readonly PrintPaymentLine[] } {
  const lines = paymentLines(source, context, labels);
  return lines.length > 0 ? { payment: lines } : {};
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
  const reference = documentReference(source);
  const meta: PrintMetaField[] = [
    { key: 'order', label: labels.order, value: reference },
    // filled by the renderer from issuedAt so digits follow `numerals`
    { key: 'date', label: labels.date, value: '' },
  ];
  if (source.cashierId) meta.push({ key: 'cashier', label: labels.cashier, value: source.cashierId });
  if (source.customerName) meta.push({ key: 'customer', label: labels.customer, value: source.customerName });
  // The table is printed under the customer, and only when there is one: a
  // counter sale's receipt is unchanged by a restaurant having a table.
  if (source.tableName) {
    meta.push({ key: 'table', label: labels.table ?? 'Table', value: source.tableName });
  }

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
    reference,
    issuedAt: source.createdAt,
    timeZone: context.timeZone,
    meta,
    ...paymentBlock(source, context, labels),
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
  const reference = documentReference(source);
  const meta: PrintMetaField[] = [
    { key: 'order', label: labels.order, value: reference },
    { key: 'date', label: labels.date, value: '' },
  ];
  if (source.cashierId) meta.push({ key: 'cashier', label: labels.cashier, value: source.cashierId });
  // A standard invoice prints the buyer's registered identity, and its name is
  // the same person: printing the customer pair as well would say the name
  // twice under two labels. The buyer block replaces it there, and only there.
  const buyerRows = buyerMetaFields(source, context, labels);
  if (source.customerName && buyerRows.length === 0) {
    meta.push({ key: 'customer', label: labels.customer, value: source.customerName });
  }
  meta.push(...buyerRows);
  if (source.tableName) {
    meta.push({ key: 'table', label: labels.table ?? 'Table', value: source.tableName });
  }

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
    reference,
    issuedAt: source.createdAt,
    timeZone: context.timeZone,
    meta,
    ...paymentBlock(source, context, labels),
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

/**
 * A return as the sale recorded it, for the customer's copy.
 *
 * This is not a copy of the sale receipt: it says what came back, in what
 * quantity, what was refunded and how, and it is the customer's proof that the
 * shop took the goods back. It carries no fiscal code: a return is not a tax
 * invoice, and putting an invoice code on one would claim it was.
 */
export interface ReturnSource {
  readonly returnId: string;
  readonly originalOrderId: string;
  /** Only an approved return may be printed (Sales.md §5). */
  readonly status: 'pending' | 'approved' | 'rejected' | 'voided';
  readonly lines: readonly {
    readonly name: string;
    readonly sku?: string | null;
    readonly qty: number;
    readonly refundAmountPiasters: number;
  }[];
  readonly refundAmountPiasters: number;
  /** The method as the sale recorded it, e.g. cash, card, store credit. */
  readonly refundMethodLabel: string;
  readonly reason: string;
  readonly approvedByLabel?: string;
  /** ISO-8601 instant the return was approved. */
  readonly approvedAt: string;
}

/** The papers a return receipt can be issued on: the counter slip, or a sheet. */
export type SheetPaper = '80mm' | 'A4' | 'A5';

/**
 * The document kind a paper implies.
 *
 * A return on a sheet is a sheet: it prints through the same three bands, the
 * same pairs and the same table as an invoice, because a customer who is handed
 * a return expects the same document they were given for the sale.
 */
function kindForPaper(paper: SheetPaper): DocumentKind {
  return paper === 'A4' ? 'invoice-a4' : paper === 'A5' ? 'invoice-a5' : 'receipt-80mm';
}

/** Why a return receipt cannot be printed, in the cashier's two languages. */
export interface ReturnNotApprovedProblem {
  readonly code: 'return-not-approved';
  readonly status: ReturnSource['status'];
  readonly message: LocalizedText;
  readonly action: LocalizedText;
}

export type ReturnDocumentBuildResult =
  | { readonly ok: true; readonly document: PrintDocument }
  | { readonly ok: false; readonly problem: ReturnNotApprovedProblem };

/**
 * Builds the customer's copy of a return, or says why it cannot be issued.
 *
 * Never throws: a pending return is an ordinary state at the counter, and the
 * cashier needs a sentence, not an exception.
 */
export function tryBuildReturnReceiptDocument(
  source: ReturnSource,
  context: DocumentContext,
  paper: SheetPaper = '80mm',
): ReturnDocumentBuildResult {
  if (source.status !== 'approved') {
    return {
      ok: false,
      problem: {
        code: 'return-not-approved',
        status: source.status,
        message: {
          ar: 'لا يمكن طباعة إشعار المرتجع قبل اعتماده.',
          en: 'A return receipt cannot be printed until the return is approved.',
        },
        action: {
          ar: 'اطلب اعتماد المرتجع من المسؤول ثم أعد الطباعة. لم يُطبع شيء.',
          en: 'Ask a supervisor to approve the return, then print again. Nothing was printed.',
        },
      },
    };
  }
  const labels = context.labels ?? labelsFor(context.locale);
  const meta: PrintMetaField[] = [
    { label: labels.originalOrder, value: source.originalOrderId },
    { label: labels.date, value: '' },
  ];
  if (source.approvedByLabel) meta.push({ label: labels.approvedBy, value: source.approvedByLabel });

  return {
    ok: true,
    document: {
      id: documentId(kindForPaper(paper), `return-${source.returnId}`, source.approvedAt),
      kind: kindForPaper(paper),
      paper: paperForKind(kindForPaper(paper)),
      direction: directionForLocale(context.locale),
      locale: context.locale,
      numerals: context.numerals,
      currencyCode: context.currencyCode,
      company: context.company,
      title: labels.returnTitle,
      // The sheet is the invoice's, the document is not: without this the chip on
      // an A4 return reads فاتورة, and a return titled as an invoice is the paper
      // that starts an argument at the counter.
      kindLabel: labels.returnTitle,
      reference: source.returnId,
      issuedAt: source.approvedAt,
      timeZone: context.timeZone,
      meta,
      body: {
        type: 'items',
        items: source.lines.map((line) => ({
          name: line.name,
          qty: line.qty,
          // What the customer gets back per item, so the column reads as money
          // rather than a row of zeros. A line with no quantity has nothing to
          // divide, so it shows the refund itself.
          unitPricePiasters:
            line.qty > 0
              ? Math.round(line.refundAmountPiasters / line.qty)
              : line.refundAmountPiasters,
          lineTotalPiasters: line.refundAmountPiasters,
          sku: line.sku ?? undefined,
        })),
        totals: [
          { kind: 'grand-total', label: labels.refundTotal, valuePiasters: source.refundAmountPiasters },
        ],
      },
      footer: buildFooter({
        company: context.company,
        // The shop's own notes first, as on an invoice: a return policy belongs on
        // the return receipt, and it was silently dropped here.
        notes: [
          ...(context.notes ?? []),
          `${labels.refundMethod}: ${source.refundMethodLabel}`,
          `${labels.returnReason}: ${source.reason}`,
        ],
        closing: labels.thankYou,
      }),
    },
  };
}

/**
 * A price offered to a customer, on the sheet the shop already uses.
 *
 * A quotation is not a fiscal document: it has no tax invoice identity, no
 * fiscal code and no tax line, because the quote a sale is written from carries
 * no tax at all. What it carries is what the customer needs to decide: the lines
 * and their prices, any discount, the total, and the day the offer stops
 * standing.
 */
export interface QuoteSource {
  readonly quoteId: string;
  /** The quote's own series, never the invoice series. */
  readonly quoteNumber: string;
  readonly status: 'draft' | 'sent' | 'converted' | 'expired' | 'cancelled';
  readonly customerName?: string | null;
  readonly lines: readonly {
    readonly name: string;
    readonly sku?: string | null;
    readonly qty: number;
    readonly unitPricePiasters: number;
    readonly lineTotalPiasters: number;
  }[];
  readonly subtotalPiasters: number;
  readonly discountPiasters?: number;
  readonly totalPiasters: number;
  /** ISO-8601 instant the offer stops standing. */
  readonly validUntil: string;
  /** The quote's own note, printed beside the shop's standard ones. */
  readonly notes?: string | null;
  /** ISO-8601 instant the quote was written. */
  readonly createdAt: string;
}

/** Why a quotation cannot be printed, in the cashier's two languages. */
export interface QuoteWithdrawnProblem {
  readonly code: 'quote-cancelled';
  readonly status: QuoteSource['status'];
  readonly message: LocalizedText;
  readonly action: LocalizedText;
}

export type QuotationBuildResult =
  | { readonly ok: true; readonly document: PrintDocument }
  | { readonly ok: false; readonly problem: TotalsProblem | QuoteWithdrawnProblem };

/**
 * Builds the quotation for A4 or A5. Not the thermal paper: a price offer is a
 * page a shop hands over or sends, and a till slip is not a document anyone
 * keeps.
 */
export function tryBuildQuotationDocument(
  source: QuoteSource,
  context: DocumentContext,
  paper: 'A4' | 'A5' = 'A4',
): QuotationBuildResult {
  // A withdrawn offer must not go out: printing it would hand a customer a price
  // the shop has already taken back.
  if (source.status === 'cancelled') {
    return {
      ok: false,
      problem: {
        code: 'quote-cancelled',
        status: source.status,
        message: {
          ar: 'لا يمكن طباعة عرض سعر ملغى.',
          en: 'A cancelled quotation cannot be printed.',
        },
        action: {
          ar: 'أنشئ عرضاً جديداً بالسعر الحالي ثم اطبعه. لم يُطبع شيء.',
          en: 'Create a new quotation at the current price, then print that. Nothing was printed.',
        },
      },
    };
  }

  // A quote carries no tax, so the rate check is not run here: the arithmetic
  // that has to hold is subtotal - discount = total.
  const check = checkInvoiceTotals({
    subtotalPiasters: source.subtotalPiasters,
    discountPiasters: source.discountPiasters,
    taxPiasters: 0,
    grandTotalPiasters: source.totalPiasters,
  });
  if (!check.ok) return { ok: false, problem: check.problem };

  const labels = context.labels ?? labelsFor(context.locale);
  const kind: DocumentKind = paper === 'A4' ? 'invoice-a4' : 'invoice-a5';
  const expired = source.status === 'expired';

  const meta: PrintMetaField[] = [
    { key: 'quotation-number', label: labels.quotationNumber, value: source.quoteNumber },
    { key: 'date', label: labels.date, value: '' },
    {
      key: 'valid-until',
      label: labels.validUntil,
      // Formatted here rather than left empty: an empty value prints the issue
      // date, and the day a price stops standing is a different day.
      value: formatDocumentDateTime(source.validUntil, context.timeZone, context.numerals),
    },
  ];
  const customer = (source.customerName ?? '').trim();
  if (customer !== '') meta.push({ key: 'customer', label: labels.customer, value: customer });

  const quoteNote = (source.notes ?? '').trim();

  return {
    ok: true,
    document: {
      id: documentId(kind, source.quoteId, source.createdAt),
      kind,
      paper: paperForKind(kind),
      direction: directionForLocale(context.locale),
      locale: context.locale,
      numerals: context.numerals,
      currencyCode: context.currencyCode,
      company: context.company,
      title: labels.quotationTitle,
      // The sheet is the invoice's; the document is not.
      kindLabel: labels.quotationTitle,
      reference: source.quoteNumber,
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
          sku: line.sku ?? undefined,
        })),
        totals: buildTotals({
          subtotalPiasters: source.subtotalPiasters,
          discountPiasters: source.discountPiasters,
          grandTotalPiasters: source.totalPiasters,
          labels,
        }),
      },
      ...(context.template ? { layout: context.template } : {}),
      footer: buildFooter({
        company: context.company,
        notes: footerNotes(context, [
          ...(quoteNote !== '' ? [quoteNote] : []),
          // An expired offer says so on its own face: the validity date alone
          // asks the customer to work out that it has passed.
          ...(expired ? [labels.quotationExpired] : []),
        ]),
        closing: labels.thankYou,
      }),
    },
  };
}

/** The fail-fast form, for callers that cannot continue without the document. */
export function buildQuotationDocument(
  source: QuoteSource,
  context: DocumentContext,
  paper: 'A4' | 'A5' = 'A4',
): PrintDocument {
  const result = tryBuildQuotationDocument(source, context, paper);
  if (!result.ok) {
    if (result.problem.code === 'quote-cancelled') {
      const error = new Error(result.problem.message.en);
      error.name = 'QuoteWithdrawnError';
      throw error;
    }
    throw new TotalsDoNotReconcileError(result.problem);
  }
  return result.document;
}

/** The fail-fast form, for callers that cannot continue without the document. */
export function buildReturnReceiptDocument(
  source: ReturnSource,
  context: DocumentContext,
  paper: SheetPaper = '80mm',
): PrintDocument {
  const result = tryBuildReturnReceiptDocument(source, context, paper);
  if (!result.ok) {
    const error = new Error(result.problem.message.en);
    error.name = 'ReturnNotApprovedError';
    throw error;
  }
  return result.document;
}
