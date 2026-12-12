/**
 * The document flow: what a document says, in the order it says it
 * (Printing.md §1.2).
 *
 * All three renderers walk this list. That is what stops the thermal receipt and
 * the A4 invoice from drifting apart: they read the same blocks and differ only
 * in how much paper they have. A block carries text in logical order and a
 * direction, never positioned glyphs, so the HTML renderer can hand the same
 * content to the browser's own text engine.
 */
import type { PrintDocument, PrintTableColumn, PrintTableRow, PrintTotalRow } from '@packages/domain-printing';
import { formatAmount, formatDocumentDateTime, labelsFor } from '@packages/domain-printing';

/** Visual weight of a text block. */
export type FlowEmphasis = 'title' | 'body' | 'bold' | 'small';

/** Where a block sits across the available width. */
export type FlowAlign = 'start' | 'end' | 'center';

/** One block of the document flow. */
export type FlowBlock =
  | { readonly kind: 'text'; readonly text: string; readonly align: FlowAlign; readonly emphasis: FlowEmphasis }
  | { readonly kind: 'row'; readonly label: string; readonly value: string; readonly emphasis: FlowEmphasis; readonly strong?: boolean }
  | { readonly kind: 'rule' }
  | { readonly kind: 'spacer'; readonly lines: number }
  | {
      readonly kind: 'table';
      readonly columns: readonly PrintTableColumn[];
      readonly rows: readonly PrintTableRow[];
      readonly showHeader: boolean;
    }
  | { readonly kind: 'totals'; readonly rows: readonly PrintTotalRow[] };

/** Builds the flow for a document. */
export function buildFlow(document: PrintDocument, options: { showSku: boolean; showTaxRegistration: boolean; footerLines: readonly string[] }): FlowBlock[] {
  const blocks: FlowBlock[] = [];
  const readingEdge: FlowAlign = document.direction === 'rtl' ? 'end' : 'start';

  // ── header ────────────────────────────────────────────────────────────────
  blocks.push({ kind: 'text', text: document.company.companyName, align: 'center', emphasis: 'title' });
  blocks.push({ kind: 'text', text: document.company.branchName, align: 'center', emphasis: 'body' });
  if (document.company.branchAddress) {
    blocks.push({ kind: 'text', text: document.company.branchAddress, align: 'center', emphasis: 'small' });
  }
  if (document.company.phone) {
    blocks.push({ kind: 'text', text: document.company.phone, align: 'center', emphasis: 'small' });
  }
  blocks.push({ kind: 'rule' });
  blocks.push({ kind: 'text', text: document.title, align: 'center', emphasis: 'bold' });

  // ── meta ──────────────────────────────────────────────────────────────────
  for (const field of document.meta) {
    if (field.label === '' && field.value === '') continue;
    const value =
      field.value === '' ? formatDocumentDateTime(document.issuedAt, document.timeZone, document.numerals) : field.value;
    blocks.push({ kind: 'row', label: field.label, value, emphasis: 'body' });
  }

  // ── body ──────────────────────────────────────────────────────────────────
  if (document.body.type === 'items') {
    blocks.push({ kind: 'rule' });
    if (document.paper === '80mm') {
      // On an 80mm head there is no room for columns: the item name takes a line
      // and its quantity and total share the next one.
      for (const item of document.body.items) {
        blocks.push({ kind: 'text', text: item.name, align: readingEdge, emphasis: 'body' });
        if (options.showSku && item.sku) {
          blocks.push({ kind: 'text', text: item.sku, align: readingEdge, emphasis: 'small' });
        }
        blocks.push({
          kind: 'row',
          label: `${formatAmount(item.qty, document.numerals)} × ${formatAmount(item.unitPricePiasters, document.numerals)}`,
          value: formatAmount(item.lineTotalPiasters, document.numerals),
          emphasis: 'body',
        });
      }
    } else {
      // On paper there is room for a real table, so the same items are printed as
      // columns instead of being stacked.
      const labels = labelsFor(document.locale);
      const columns: PrintTableColumn[] = [
        { key: 'name', label: labels.item, weight: 5 },
        { key: 'qty', label: labels.qty, weight: 1, align: 'end' },
        { key: 'unitPrice', label: labels.unitPrice, weight: 2, align: 'end' },
        { key: 'lineTotal', label: labels.lineTotal, weight: 2, align: 'end' },
      ];
      const rows: PrintTableRow[] = document.body.items.map((item) => ({
        name: item.name,
        qty: formatAmount(item.qty, document.numerals),
        unitPrice: formatAmount(item.unitPricePiasters, document.numerals),
        lineTotal: formatAmount(item.lineTotalPiasters, document.numerals),
      }));
      blocks.push({ kind: 'table', columns, rows, showHeader: true });
    }
    blocks.push({ kind: 'rule' });
    blocks.push({ kind: 'totals', rows: document.body.totals });
  } else if (document.body.type === 'table') {
    blocks.push({ kind: 'spacer', lines: 1 });
    blocks.push({ kind: 'table', columns: document.body.columns, rows: document.body.rows, showHeader: true });
    if (document.body.totals && document.body.totals.length > 0) {
      blocks.push({ kind: 'rule' });
      blocks.push({ kind: 'totals', rows: document.body.totals });
    }
  } else {
    blocks.push({ kind: 'rule' });
    for (const paragraph of document.body.paragraphs) {
      blocks.push({ kind: 'text', text: paragraph, align: readingEdge, emphasis: 'body' });
    }
  }

  // ── footer ────────────────────────────────────────────────────────────────
  blocks.push({ kind: 'rule' });
  for (const note of document.footer.notes) {
    const isTaxNote =
      document.company.taxRegistrationNumber !== undefined && note.includes(document.company.taxRegistrationNumber);
    if (isTaxNote && !options.showTaxRegistration) continue;
    blocks.push({ kind: 'text', text: note, align: 'center', emphasis: 'small' });
  }
  for (const line of options.footerLines) {
    blocks.push({ kind: 'text', text: line, align: 'center', emphasis: 'small' });
  }
  if (document.footer.closing) {
    blocks.push({ kind: 'text', text: document.footer.closing, align: 'center', emphasis: 'body' });
  }
  if (document.footer.licenseLine) {
    blocks.push({ kind: 'text', text: document.footer.licenseLine, align: 'center', emphasis: 'small' });
  }

  return blocks;
}

/** Text of a total row as printed: the grand total carries the currency. */
export function totalCellText(total: PrintTotalRow, document: PrintDocument): string {
  const amount = formatAmount(total.valuePiasters, document.numerals);
  const signed = total.isDeduction ? `-${amount}` : amount;
  return total.kind === 'grand-total' ? `${signed} ${document.currencyCode}` : signed;
}
