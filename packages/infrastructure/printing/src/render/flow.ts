/**
 * The document flow: what a document says, in the order it says it
 * (Printing.md §1.2).
 *
 * All three renderers walk this list. That is what stops the thermal receipt and
 * the A4 invoice from drifting apart: they read the same blocks and differ only
 * in how much paper they have. A block carries text in logical order and a
 * direction, never positioned glyphs, so the HTML renderer can hand the same
 * content to the browser's own text engine.
 *
 * The order and the content come from the tenant's layout
 * (`@packages/domain-printing` template model) when the document carries one, and
 * from the standard layout when it does not. Nothing here decides what an invoice
 * contains any more: it walks the owner's list of blocks and fields and asks the
 * document for the values. That is what makes one editor change the invoice, the
 * receipt, the PDF and the preview at once.
 */
import type {
  PrintComposition,
  PrintDocument,
  PrintTableColumn,
  PrintTableRow,
  PrintTotalRow,
  TemplateBlock,
  TemplateField,
  TemplateFieldId,
  TenantPrintTemplate,
} from '@packages/domain-printing';
import {
  clampFieldScale,
  formatAmount,
  formatDocumentDateTime,
  formatQuantity,
  labelsFor,
  resolveTenantPrintTemplate,
  type PrintLabels,
} from '@packages/domain-printing';

/** Visual weight of a text block. */
/**
 * The shop's own notes, without the tax-registration line.
 *
 * The tax number is its own field so a tenant that reports cannot lose it while
 * losing the return policy; keeping it out of the notes is what lets the two be
 * placed and protected separately.
 */
function sheetNotes(document: PrintDocument): string[] {
  const taxNumber = document.company.taxRegistrationNumber;
  return document.footer.notes.filter((note) => taxNumber === undefined || !note.includes(taxNumber));
}

export type FlowEmphasis = 'title' | 'heading' | 'body' | 'bold' | 'small';

/** Where a block sits across the available width. */
export type FlowAlign = 'start' | 'end' | 'center';

/**
 * The layout a document prints with: the caller's, else the document's own, else
 * the standard one, repaired against the protection rules.
 *
 * One function rather than a call per renderer, so the blocks and the watermark
 * can never be resolved from two different layouts.
 */
function resolveTemplate(document: PrintDocument, options: FlowOptions) {
  return resolveTenantPrintTemplate({
    stored: options.template ?? document.layout ?? null,
    context: { eInvoicingEnabled: document.fiscalQr !== undefined },
    documentKind: document.kind,
    composition: options.design ?? document.layout?.composition ?? 'centred',
  });
}

/**
 * The text to print faintly behind the page, or undefined when the layout leaves
 * the watermark off — which is the default for every tenant.
 *
 * Off by default is a business rule, not a style choice: a mark over a fiscal
 * document is the shop's decision, and an invoice that has to go to the tax
 * authority stays clean unless the shop asks otherwise.
 */
export function documentWatermark(document: PrintDocument, options: FlowOptions): string | undefined {
  const block = resolveTemplate(document, options).template.blocks.find((entry) => entry.id === 'watermark');
  if (!block || !block.visible) return undefined;
  const text = textOf(block, 'watermark-text') ?? document.title;
  return text.trim() === '' ? undefined : text;
}

/** A caption-above-value pair on a sheet: the label small and grey, the value bold. */
export interface SheetPair {
  readonly label: string;
  readonly value: string;
}

/**
 * The sheet, grouped into the parts both renderers draw: the header band, the
 * title, the pairs under it, the items, the money, the sections, the closing box,
 * the code and the footer line.
 *
 * Grouping lives here rather than in either renderer because a document printed
 * from the browser and one printed from the code-generated PDF are the same
 * document: when the grouping lived only in the HTML renderer, the PDF path lost
 * the navy bar, the closing box and the section headings, and a shop handed its
 * customer a different invoice depending on which path its machine took.
 */
export interface SheetModel {
  readonly shopName: string;
  readonly shopLine: string;
  /** The document kind, in the document's language: the small chip in the band. */
  readonly chip: string;
  readonly headerPairs: readonly SheetPair[];
  readonly title: string;
  readonly bodyPairs: readonly SheetPair[];
  readonly middle: readonly FlowBlock[];
  readonly totals?: FlowBlock;
  readonly sections: readonly FlowBlock[];
  readonly thanks?: FlowBlock;
  readonly qr?: FlowBlock;
  /** The footer line's cells, in order, from the reading edge. */
  readonly footer: readonly FlowBlock[];
}

/** Groups the flow into the sheet's parts (Printing.md §9.4). */
export function buildSheet(document: PrintDocument, blocks: readonly FlowBlock[]): SheetModel {
  const firstRule = blocks.findIndex((block) => block.kind === 'rule');
  const tableFrom = blocks.findIndex((block) => block.kind === 'table');
  const totalsFrom = blocks.findIndex((block) => block.kind === 'totals');
  const qrFrom = blocks.findIndex((block) => block.kind === 'qr');

  const headerTexts = blocks.slice(0, firstRule >= 0 ? firstRule : 0).filter((block) => block.kind === 'text');
  const metaRows = blocks.slice(0, tableFrom >= 0 ? tableFrom : blocks.length).filter((block) => block.kind === 'row');
  const endBlocks = blocks.slice(totalsFrom >= 0 ? totalsFrom : blocks.length);
  const footerBlocks = blocks
    .slice(blocks.findIndex((block, index) => index > (qrFrom >= 0 ? qrFrom : totalsFrom) && block.kind === 'text'))
    .filter((block) => block.kind === 'text');

  const textOf = (block: FlowBlock): string => (block.kind === 'text' ? block.text : '');
  const titleBlock = blocks.find((block) => block.kind === 'text' && block.emphasis === 'bold');
  const totalsBlock = endBlocks.find((block) => block.kind === 'totals');
  const qrBlock = endBlocks.find((block) => block.kind === 'qr');
  const sectionBlocks = blocks.filter((block) => block.kind === 'section');
  const thanksBlock = blocks.find((block) => block.kind === 'thanks');
  const consumed = new Set<unknown>([...headerTexts, ...metaRows, titleBlock, totalsBlock, qrBlock, ...footerBlocks]);

  const labels = labelsFor(document.locale);
  const chip =
    document.kindLabel ??
    (document.kind === 'invoice-a4' || document.kind === 'invoice-a5'
      ? labels.invoiceTitle
      : document.kind === 'report'
        ? labels.reportTitle
        : labels.receiptTitle);

  const asPair = (block: FlowBlock): SheetPair =>
    block.kind === 'row' ? { label: block.label, value: block.value } : { label: '', value: '' };

  return {
    shopName: headerTexts.length > 0 ? textOf(headerTexts[0] as FlowBlock) : document.company.companyName,
    // One line of metadata, separated by space rather than punctuation, as the
    // reference sheets have it.
    shopLine: headerTexts.slice(1).map(textOf).filter(Boolean).join('   '),
    chip,
    headerPairs: metaRows.slice(0, 2).map(asPair),
    title: titleBlock ? textOf(titleBlock) : document.title,
    bodyPairs: metaRows.slice(2).map(asPair),
    middle: blocks.filter(
      // A rule with nothing between it and the next band is a stray line: the bands
      // carry their own hairlines (Printing.md §9.1).
      (block) => !consumed.has(block) && block.kind !== 'rule' && block.kind !== 'section' && block.kind !== 'thanks',
    ),
    ...(totalsBlock ? { totals: totalsBlock } : {}),
    sections: sectionBlocks,
    ...(thanksBlock ? { thanks: thanksBlock } : {}),
    ...(qrBlock ? { qr: qrBlock } : {}),
    footer: footerBlocks,
  };
}

/** One block of the document flow. */
export type FlowBlock =
  | {
      readonly kind: 'text';
      readonly text: string;
      readonly align: FlowAlign;
      readonly emphasis: FlowEmphasis;
      /** Type-size multiplier from the tenant's layout; absent means 1. */
      readonly scale?: number;
    }
  | {
      readonly kind: 'row';
      readonly label: string;
      readonly value: string;
      readonly emphasis: FlowEmphasis;
      readonly strong?: boolean;
      readonly scale?: number;
    }
  | {
      /**
       * A titled block below the totals: the shop's notes, then the payment
       * block. One block rather than a heading plus loose lines, so a renderer
       * can keep the heading with its content on one page.
       */
      readonly kind: 'section';
      readonly title: string;
      readonly align: FlowAlign;
      readonly lines?: readonly string[];
      readonly rows?: readonly { readonly label: string; readonly value: string }[];
    }
  | {
      /** The closing line in the sheet's light-filled box. Thermal paper keeps it in the footer. */
      readonly kind: 'thanks';
      readonly text: string;
      readonly align: FlowAlign;
    }
  | { readonly kind: 'rule' }
  | { readonly kind: 'spacer'; readonly lines: number }
  | {
      readonly kind: 'table';
      readonly columns: readonly PrintTableColumn[];
      readonly rows: readonly PrintTableRow[];
      readonly showHeader: boolean;
    }
  | { readonly kind: 'totals'; readonly rows: readonly PrintTotalRow[] }
  /** The ZATCA QR, drawn by each renderer in its own medium. */
  | { readonly kind: 'qr'; readonly payload: string; readonly caption?: string };

/**
 * How the page is composed. `centred` is the shop-stationery look: everything on
 * the centre line, the fiscal code under the totals. `split` is the corporate
 * look: the letterhead sits on the reading edge, the document title on the
 * opposite edge, and the fiscal code goes to the top of the page with the
 * identity block so the bottom of the page is only the money.
 */
export type PrintDesign = PrintComposition;

export interface FlowOptions {
  showSku: boolean;
  showTaxRegistration: boolean;
  footerLines: readonly string[];
  /** Composition for the standard layout; a tenant's own layout wins over it. */
  design?: PrintComposition;
  /**
   * Renders this layout instead of the document's. The editor's live preview
   * uses it to show an unsaved change without rebuilding the document.
   */
  template?: TenantPrintTemplate;
  /** Labels of the print language; defaults to the document's locale. */
  labels?: PrintLabels;
}

/** Finds a field of a block, or undefined when the layout does not carry it. */
function fieldOf(block: TemplateBlock, id: TemplateFieldId): TemplateField | undefined {
  return block.fields.find((field) => field.id === id);
}

/** True when the field is absent (older layout) or explicitly shown. */
function shown(block: TemplateBlock, id: TemplateFieldId): boolean {
  return fieldOf(block, id)?.visible !== false;
}

/** The static text the owner set for a field, or undefined to follow the document. */
function textOf(block: TemplateBlock, id: TemplateFieldId): string | undefined {
  const text = fieldOf(block, id)?.text;
  return text && text.trim() !== '' ? text : undefined;
}

function scaleOf(block: TemplateBlock, id: TemplateFieldId): number | undefined {
  // Clamped here, at the one point where a stored scale becomes a block: every
  // renderer reads blocks, so a file edited in an external designer cannot push a
  // field past the bounds the editor enforces (Printing.md §8.3).
  const scale = clampFieldScale(fieldOf(block, id)?.scale);
  return scale && scale !== 1 ? scale : undefined;
}

function boldOf(block: TemplateBlock, id: TemplateFieldId): boolean | undefined {
  return fieldOf(block, id)?.bold === true ? true : undefined;
}

/** Attaches a size to a block only when it differs from normal. */
function withScale<T extends FlowBlock>(block: T, scale: number | undefined): T {
  if (scale === undefined || scale === 1) return block;
  return { ...block, scale } as T;
}

/** The total row a template field governs, by the row's own kind. */
const TOTAL_FIELD_BY_KIND: Readonly<Record<PrintTotalRow['kind'], TemplateFieldId>> = {
  subtotal: 'total-subtotal',
  discount: 'total-discount',
  'taxable-base': 'total-taxable-base',
  tax: 'total-tax',
  'grand-total': 'total-grand-total',
  other: 'total-other',
};

/** Builds the flow for a document. */
export function buildFlow(document: PrintDocument, options: FlowOptions): FlowBlock[] {
  const labels = options.labels ?? labelsFor(document.locale);
  const blocks: FlowBlock[] = [];
  const readingEdge: FlowAlign = document.direction === 'rtl' ? 'end' : 'start';

  // The document carries the tenant's layout when there is one. Resolving it here
  // rather than trusting it is the second line of defence: the model already
  // repairs a stored layout that hides something protected, and this catches a
  // document built by a caller that skipped the store.
  const resolved = resolveTemplate(document, options);
  const template = resolved.template;
  const design: PrintComposition = template.composition;
  const eInvoicing = document.fiscalQr !== undefined;

  // In the split design the identity block moves to the reading edge and the
  // title to the opposite edge; the centred design keeps everything on the
  // centre line.
  const headAlign: FlowAlign = design === 'split' ? readingEdge : 'center';
  const titleAlign: FlowAlign = design === 'split' ? (readingEdge === 'end' ? 'start' : 'end') : 'center';
  const footAlign: FlowAlign = design === 'split' ? readingEdge : 'center';

  const byId = new Map(template.blocks.map((block) => [block.id, block]));
  /** A block the tenant hid, unless hiding it would remove something protected. */
  const visible = (id: TemplateBlock['id']): TemplateBlock | null => {
    const block = byId.get(id);
    if (!block) return null;
    // The fiscal code is not a preference: a document that carries one prints it.
    if (id === 'fiscal-qr' && eInvoicing) return block;
    return block.visible ? block : null;
  };

  for (const blockId of template.blocks.map((block) => block.id)) {
    const block = visible(blockId);
    if (!block) continue;

    switch (block.id) {
      case 'identity': {
        const before = blocks.length;
        const push = (id: TemplateFieldId, emphasis: FlowEmphasis, text: string | undefined): void => {
          if (!text || !shown(block, id)) return;
          blocks.push(
            withScale(
              {
                kind: 'text',
                text,
                align: headAlign,
                emphasis: boldOf(block, id) ? 'bold' : emphasis,
              },
              scaleOf(block, id),
            ),
          );
        };
        push('identity-company-name', 'title', document.company.companyName);
        push('identity-branch-name', 'body', document.company.branchName);
        push('identity-branch-address', 'small', document.company.branchAddress);
        push('identity-phone', 'small', document.company.phone);
        if (blocks.length > before) blocks.push({ kind: 'rule' });
        break;
      }

      case 'title': {
        if (!shown(block, 'title-document')) break;
        blocks.push(
          withScale(
            {
              kind: 'text',
              text: textOf(block, 'title-document') ?? document.title,
              align: titleAlign,
              emphasis: 'bold',
            },
            scaleOf(block, 'title-document'),
          ),
        );
        break;
      }

      case 'meta': {
        for (const field of document.meta) {
          const templateFieldId = field.key ? (`meta-${field.key}` as TemplateFieldId) : undefined;
          const templateField = templateFieldId ? fieldOf(block, templateFieldId) : undefined;
          // A row the layout knows about can be hidden or renamed; a row it does
          // not know about (a report's period, a new field) prints as built.
          if (templateField && !templateField.visible) continue;
          if (field.label === '' && field.value === '') continue;
          const value =
            field.value === ''
              ? formatDocumentDateTime(document.issuedAt, document.timeZone, document.numerals)
              : field.value;
          blocks.push(
            withScale(
              {
                kind: 'row',
                label: templateField?.text?.trim() || field.label,
                value,
                emphasis: 'body',
                ...(templateField?.bold ? { strong: true } : {}),
              },
              clampFieldScale(templateField?.scale) !== 1 ? clampFieldScale(templateField?.scale) : undefined,
            ),
          );
        }
        break;
      }

      case 'items': {
        blocks.push({ kind: 'rule' });
        if (document.body.type !== 'items') break;
        if (document.paper === '80mm') {
          // On an 80mm head there is no room for columns: the item name takes a line
          // and its quantity and total share the next one.
          for (const item of document.body.items) {
            if (shown(block, 'item-name')) {
              blocks.push(
                withScale(
                  { kind: 'text', text: item.name, align: readingEdge, emphasis: 'body' },
                  scaleOf(block, 'item-name'),
                ),
              );
            }
            if (options.showSku && item.sku && shown(block, 'item-sku')) {
              blocks.push({ kind: 'text', text: item.sku, align: readingEdge, emphasis: 'small' });
            }
            if (item.taxStatement && shown(block, 'item-tax-statement')) {
              // Directly under the item it belongs to: on this paper there is no
              // column to put it in.
              blocks.push({ kind: 'text', text: item.taxStatement, align: readingEdge, emphasis: 'small' });
            }
            const parts: string[] = [];
            if (shown(block, 'item-qty')) parts.push(formatQuantity(item.qty, document.numerals));
            if (shown(block, 'item-unit-price')) parts.push(formatAmount(item.unitPricePiasters, document.numerals));
            const value = shown(block, 'item-line-total')
              ? formatAmount(item.lineTotalPiasters, document.numerals)
              : '';
            if (parts.length === 0 && value === '') continue;
            blocks.push(
              withScale(
                { kind: 'row', label: parts.join(' × '), value, emphasis: 'body' },
                scaleOf(block, 'item-line-total') ?? scaleOf(block, 'item-unit-price'),
              ),
            );
          }
        } else {
          // On paper there is room for a real table, so the same items are printed as
          // columns instead of being stacked. The layout decides which columns exist,
          // in which order, under which heading and at what size.
          const column = (
            id: TemplateFieldId,
            key: string,
            label: string,
            weight: number,
            align?: 'start' | 'end',
          ): PrintTableColumn | null =>
            shown(block, id)
              ? {
                  key,
                  label: textOf(block, id) ?? label,
                  weight,
                  ...(align ? { align } : {}),
                  ...(scaleOf(block, id) ? { scale: scaleOf(block, id) } : {}),
                }
              : null;
          const columns = [
            column('item-name', 'name', labels.item, 5),
            column('item-qty', 'qty', labels.qty, 1, 'end'),
            column('item-unit-price', 'unitPrice', labels.unitPrice, 2, 'end'),
            column('item-line-total', 'lineTotal', labels.lineTotal, 2, 'end'),
          ].filter((entry): entry is PrintTableColumn => entry !== null);
          if (columns.length > 0) {
            const rows: PrintTableRow[] = document.body.items.map((item) => ({
              name: item.name,
              qty: formatQuantity(item.qty, document.numerals),
              unitPrice: formatAmount(item.unitPricePiasters, document.numerals),
              lineTotal: formatAmount(item.lineTotalPiasters, document.numerals),
            }));
            blocks.push({ kind: 'table', columns, rows, showHeader: true });
            if (shown(block, 'item-tax-statement')) {
              // On paper it is a note under the table, prefixed with the item,
              // rather than a fifth column squeezing the money columns on A5.
              for (const item of document.body.items) {
                if (!item.taxStatement) continue;
                blocks.push({
                  kind: 'text',
                  text: `${item.name}: ${item.taxStatement}`,
                  align: readingEdge,
                  emphasis: 'small',
                });
              }
            }
          }
        }
        blocks.push({ kind: 'rule' });
        break;
      }

      case 'totals': {
        if (document.body.type === 'items') {
          blocks.push({ kind: 'totals', rows: applyTotalsLayout(document.body.totals, block) });
        } else if (document.body.type === 'table' && document.body.totals && document.body.totals.length > 0) {
          blocks.push({ kind: 'totals', rows: applyTotalsLayout(document.body.totals, block) });
        }
        // On paper with a column to spare, the shop's notes and the payment block
        // sit under the totals as their own sections, which is the order the
        // reference sheets use (Printing.md §9.1). Thermal paper has no room for
        // a heading, so it keeps them in the footer.
        if (document.paper !== '80mm') {
          const notes = sheetNotes(document);
          if (notes.length > 0) {
            blocks.push({ kind: 'section', title: labels.notes, align: readingEdge, lines: notes });
          }
          if (document.payment && document.payment.length > 0) {
            blocks.push({
              kind: 'section',
              title: labels.paymentDetails,
              align: readingEdge,
              rows: document.payment.map((line) => ({ label: line.label, value: line.value })),
            });
          }
          // The closing line closes the sheet in its own box: money, notes, payment,
          // thank you, code, footer, which is the reference's order.
          const footerBlock = byId.get('footer');
          const closing = footerBlock
            ? (textOf(footerBlock, 'footer-closing') ?? document.footer.closing)
            : document.footer.closing;
          if (closing && (!footerBlock || shown(footerBlock, 'footer-closing'))) {
            blocks.push({ kind: 'thanks', text: closing, align: readingEdge });
          }
        }
        break;
      }

      case 'fiscal-qr': {
        if (!document.fiscalQr || !shown(block, 'fiscal-qr')) break;
        blocks.push({ kind: 'rule' });
        blocks.push({ kind: 'qr', payload: document.fiscalQr.payload, caption: document.fiscalQr.caption });
        break;
      }

      case 'footer': {
        blocks.push({ kind: 'rule' });
        const taxNumber = document.company.taxRegistrationNumber;
        const isTaxNote = (note: string): boolean => taxNumber !== undefined && note.includes(taxNumber);
        // The tax number is its own field so that it can be protected on its own:
        // a tenant that reports cannot lose it while losing the return policy.
        if (taxNumber && shown(block, 'footer-tax-registration')) {
          const label = textOf(block, 'footer-tax-registration') ?? labels.taxRegistration;
          blocks.push(
            withScale(
              { kind: 'text', text: `${label}: ${taxNumber}`, align: footAlign, emphasis: 'small' },
              scaleOf(block, 'footer-tax-registration'),
            ),
          );
        } else if (taxNumber && eInvoicing && !options.showTaxRegistration) {
          // The setting hides the number for a shop that does not report; a
          // reporting tenant prints it whatever the branch preference says.
          const label = textOf(block, 'footer-tax-registration') ?? labels.taxRegistration;
          blocks.push({ kind: 'text', text: `${label}: ${taxNumber}`, align: footAlign, emphasis: 'small' });
        }
        // A sheet printed the shop's notes above the payment block; printing them
        // again here would say the same thing twice on one page. The tax number
        // below is a separate field and still prints.
        if (document.paper === '80mm' && shown(block, 'footer-notes')) {
          const override = textOf(block, 'footer-notes');
          const notes = override
            ? override.split('\n').map((line) => line.trim()).filter(Boolean)
            : document.footer.notes.filter((note) => !isTaxNote(note));
          for (const note of notes) {
            blocks.push(
              withScale({ kind: 'text', text: note, align: footAlign, emphasis: 'small' }, scaleOf(block, 'footer-notes')),
            );
          }
        }
        for (const line of options.footerLines) {
          blocks.push({ kind: 'text', text: line, align: footAlign, emphasis: 'small' });
        }
        // On a sheet the closing line printed in its own box under the payment
        // block; the footer keeps the licence line, which is a different statement.
        if (document.paper === '80mm' && document.footer.closing && shown(block, 'footer-closing')) {
          blocks.push(
            withScale(
              {
                kind: 'text',
                text: textOf(block, 'footer-closing') ?? document.footer.closing,
                align: footAlign,
                emphasis: 'body',
              },
              scaleOf(block, 'footer-closing'),
            ),
          );
        }
        if (document.footer.licenseLine && shown(block, 'footer-license')) {
          blocks.push({ kind: 'text', text: document.footer.licenseLine, align: footAlign, emphasis: 'small' });
        }
        break;
      }
    }
  }

  return blocks;
}

/**
 * The totals rows the layout asks for, in the layout's order of importance.
 *
 * A row the owner hid is dropped unless it is protected, and the size the owner
 * set for the grand total reaches the renderers on the row itself, so "make the
 * total bigger" is one number rather than a special case per renderer.
 */
function applyTotalsLayout(rows: readonly PrintTotalRow[], block: TemplateBlock): PrintTotalRow[] {
  const out: PrintTotalRow[] = [];
  for (const row of rows) {
    const fieldId = TOTAL_FIELD_BY_KIND[row.kind];
    const field = fieldOf(block, fieldId);
    if (field && !field.visible) continue;
    const label = field?.text?.trim();
    out.push({
      ...row,
      ...(label ? { label } : {}),
      ...(clampFieldScale(field?.scale) && clampFieldScale(field?.scale) !== 1
        ? { scale: clampFieldScale(field?.scale) }
        : {}),
      ...(field?.bold ? { bold: true } : {}),
    });
  }
  return out;
}

/** Text of a total row as printed: the grand total carries the currency. */
export function totalCellText(total: PrintTotalRow, document: PrintDocument): string {
  const amount = formatAmount(total.valuePiasters, document.numerals);
  // One phrase, not two fields: a non-breaking space keeps the currency against
  // the amount in both directions, where an ordinary space opens a gap that reads
  // as a separate column (Printing.md §9.1).
  return total.kind === 'grand-total' ? `${amount}\u00A0${document.currencyCode}` : amount;
}
