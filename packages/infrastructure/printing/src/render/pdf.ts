/**
 * The PDF renderer (Printing.md §2.5).
 *
 * The PDF is produced in code rather than by driving a browser's print dialog
 * because the fallback must work with no browser and no print dialog to click:
 * the shop prints the file from the OS afterwards. Producing it here means the
 * font is embedded, the shaping and bidi come from the same engine the thermal
 * path uses, and the result can be asserted on in a test.
 *
 * Every glyph is placed explicitly with Identity-H encoding, so a viewer draws
 * the exact glyphs chosen here and cannot re-shape the text with a different
 * engine. Each line also carries an `/ActualText` span, which is what makes
 * copy-and-paste out of the PDF return logical Arabic rather than visual-order
 * presentation forms.
 */
import type { PrintDocument, PrintSettings, PrintTableColumn } from '@packages/domain-printing';
import type { TrueTypeFont } from '../text/ttf';
import { layoutText, type LayoutResult } from '../text/layout';
import { PdfWriter, pdfNumber, pdfUtf16HexString } from '../pdf/writer';
import { embedTrueTypeFont, type EmbeddedFont, type UsedGlyphs } from '../pdf/font-embed';
import type { PrintDesign } from './flow';
import { buildFlow, documentWatermark, totalCellText, type FlowEmphasis } from './flow';
import { encodeQrMatrix } from '../qr/encode';

/** Page dimensions in PostScript points. */
export const PAGE_SIZES = {
  A4: { width: 595.276, height: 841.89 },
  A5: { width: 419.528, height: 595.276 },
  '80mm': { width: 226.772, height: 841.89 },
} as const;

/** Type sizes in points at scale 1. */
const TYPE = {
  title: 18,
  bold: 11.5,
  body: 10.5,
  small: 8.5,
} as const;

/** Leading, as a multiple of the type size. Amiri is a tall face. */
const LEADING = 1.45;

export interface PdfRenderOptions {
  /** Page composition: the centred shop layout, or the split corporate one. */
  readonly design?: PrintDesign;
  readonly font: TrueTypeFont;
  readonly boldFont: TrueTypeFont;
  readonly settings: PrintSettings;
  /**
   * Embed only the outlines the document draws (default true). Turning it off
   * embeds the whole font program, which is how the subsetter is checked: the two
   * files must render identically.
   */
  readonly subsetFont?: boolean;
}

/** A rendered PDF. */
export interface RenderedPdf {
  readonly bytes: Uint8Array;
  readonly pageCount: number;
  /** Code points the font could not draw; surfaced rather than dropped. */
  readonly missingCodePoints: readonly number[];
}

/** One positioned block of text, already wrapped to its box. */
interface TextItem {
  readonly kind: 'text';
  readonly layout: LayoutResult;
  readonly size: number;
  readonly bold: boolean;
  /** Left edge of the box, in points from the page's left margin. */
  readonly offsetX: number;
}

/** A horizontal rule, or a spacer standing in for one. */
interface RuleItem {
  readonly kind: 'rule';
  readonly size: number;
}

/** A label/value pair sharing one baseline, at opposite edges of the page. */
interface RowItem {
  readonly kind: 'row';
  readonly label: LayoutResult;
  readonly value: LayoutResult;
  readonly size: number;
  readonly bold: boolean;
  readonly labelOffsetX: number;
  readonly valueOffsetX: number;
}

/**
 * One table row: its cells share a baseline and move together.
 *
 * Pushing each cell as its own item stacked the cells of a row vertically and let
 * the page break fall between them, which printed a row split across two pages.
 */
interface TableRowItem {
  readonly kind: 'tableRow';
  readonly cells: ReadonlyArray<{ readonly layout: LayoutResult; readonly offsetX: number }>;
  readonly size: number;
  readonly bold: boolean;
}

/** The fiscal QR, drawn as vector modules so it stays sharp at any zoom. */
interface QrItem {
  readonly kind: 'qr';
  readonly payload: string;
  /** Side of the drawn code, in points. */
  readonly side: number;
}

type Item = TextItem | RuleItem | RowItem | TableRowItem | QrItem;

/** Renders a document to PDF bytes. */
export function renderPdf(document: PrintDocument, options: PdfRenderOptions): RenderedPdf {
  const { settings } = options;
  const page = PAGE_SIZES[document.paper];
  const margin = (settings.marginMm * 72) / 25.4;
  const contentWidth = page.width - margin * 2;
  const contentHeight = page.height - margin * 2;
  const missing: number[] = [];
  const usedRegular: UsedGlyphs = new Map();
  const usedBold: UsedGlyphs = new Map();

  const flowOptions = {
    showSku: settings.showSku,
    showTaxRegistration: settings.showTaxRegistration,
    footerLines: settings.footerLines,
    design: options.design,
  };
  const blocks = buildFlow(document, flowOptions);
  // The layout decides whether the page carries a mark; both renderers ask the
  // same function, so paper and PDF cannot disagree about it.
  const watermark = documentWatermark(document, flowOptions);
  const watermarkLine = watermark
    ? layoutText(watermark, {
        font: options.boldFont,
        size: 64,
        maxWidth: 2000,
        align: 'start',
        direction: document.direction,
      }).lines[0]
    : undefined;

  const typeFor = (emphasis: FlowEmphasis, scale = 1): { size: number; bold: boolean } => ({
    size:
      (emphasis === 'title'
        ? TYPE.title
        : emphasis === 'bold'
          ? TYPE.bold
          : emphasis === 'small'
            ? TYPE.small
            : TYPE.body) *
      settings.fontScale *
      scale,
    bold: emphasis === 'title' || emphasis === 'bold',
  });

  /** Lays out one run of text inside a box and records the glyphs it uses. */
  const layoutIn = (
    text: string,
    size: number,
    bold: boolean,
    boxWidth: number,
    align: 'start' | 'end' | 'center',
  ): LayoutResult => {
    const font = bold ? options.boldFont : options.font;
    const result = layoutText(text, {
      font,
      size,
      maxWidth: boxWidth,
      direction: document.direction,
      align,
      lineHeightFactor: 1,
    });
    missing.push(...result.missingCodePoints);
    const used = bold ? usedBold : usedRegular;
    for (const line of result.lines) {
      for (const glyph of line.glyphs) {
        const set = used.get(glyph.glyphId) ?? new Set<number>();
        set.add(glyph.codePoint);
        used.set(glyph.glyphId, set);
      }
    }
    return result;
  };

  const items: Item[] = [];
  const readingAlign: 'start' | 'end' = document.direction === 'rtl' ? 'end' : 'start';

  const pushText = (
    text: string,
    emphasis: FlowEmphasis,
    align: 'start' | 'end' | 'center',
    scale = 1,
  ): void => {
    const { size, bold } = typeFor(emphasis, scale);
    items.push({ kind: 'text', layout: layoutIn(text, size, bold, contentWidth, align), size, bold, offsetX: 0 });
  };

  const pushRow = (
    label: string,
    value: string,
    emphasis: FlowEmphasis,
    strong = false,
    scale = 1,
  ): void => {
    const { size, bold } = typeFor(strong ? 'bold' : emphasis, scale);
    // The label takes the reading edge and the value the far edge. Each gets its
    // own box, so a long label cannot push the value off the page, and they share
    // one baseline so a row reads as one line.
    const labelWidth = contentWidth * 0.62;
    const valueWidth = contentWidth - labelWidth;
    const valueOffset = document.direction === 'rtl' ? 0 : labelWidth;
    const labelOffset = document.direction === 'rtl' ? valueWidth : 0;
    items.push({
      kind: 'row',
      label: layoutIn(label, size, bold, labelWidth, readingAlign),
      value: layoutIn(value, size, bold, valueWidth, readingAlign === 'end' ? 'start' : 'end'),
      size,
      bold,
      labelOffsetX: labelOffset,
      valueOffsetX: valueOffset,
    });
  };

  /** Column geometry for a table, ordered right to left for Arabic documents. */
  const columnGeometry = (
    columns: readonly PrintTableColumn[],
  ): Array<{ column: PrintTableColumn; offsetX: number; width: number }> => {
    const totalWeight = columns.reduce((sum, column) => sum + column.weight, 0) || 1;
    const widths = columns.map((column) => (column.weight / totalWeight) * contentWidth);
    const ordered = document.direction === 'rtl' ? [...columns].reverse() : [...columns];
    const orderedWidths = document.direction === 'rtl' ? [...widths].reverse() : widths;
    let cursor = 0;
    return ordered.map((column, index) => {
      const geometry = { column, offsetX: cursor, width: orderedWidths[index] };
      cursor += orderedWidths[index];
      return geometry;
    });
  };

  for (const block of blocks) {
    switch (block.kind) {
      case 'text':
        pushText(block.text, block.emphasis, block.align, block.scale ?? 1);
        break;
      case 'row':
        pushRow(block.label, block.value, block.emphasis, block.strong, block.scale ?? 1);
        break;
      case 'thanks':
        pushText(block.text, 'bold', block.align);
        break;
      case 'section':
        // The same order the sheet uses: heading, then its lines, then its rows.
        pushText(block.title, 'bold', block.align);
        for (const line of block.lines ?? []) pushText(line, 'small', block.align);
        for (const row of block.rows ?? []) pushRow(row.label, row.value, 'body');
        break;
      case 'rule':
        items.push({ kind: 'rule', size: TYPE.body * settings.fontScale });
        break;
      case 'spacer':
        items.push({ kind: 'rule', size: TYPE.body * settings.fontScale * block.lines });
        break;
      case 'qr':
        // 90 points is about 32mm: large enough to scan from a phone at reading
        // distance, small enough to leave the totals room on an A5 page.
        items.push({ kind: 'qr', payload: block.payload, side: 90 * settings.fontScale });
        if (block.caption) pushText(block.caption, 'small', 'center');
        break;
      case 'totals':
        for (const total of block.rows) {
          pushRow(
            total.label,
            totalCellText(total, document),
            'body',
            total.kind === 'grand-total' || total.bold === true,
            total.scale ?? 1,
          );
        }
        break;
      case 'table': {
        const geometry = columnGeometry(block.columns);
        if (block.showHeader) {
          const header = typeFor('bold');
          items.push({
            kind: 'tableRow',
            cells: geometry.map((entry) => ({
              layout: layoutIn(
                entry.column.label,
                header.size,
                header.bold,
                entry.width,
                entry.column.align === 'end' ? 'end' : readingAlign,
              ),
              offsetX: entry.offsetX,
            })),
            size: header.size,
            bold: header.bold,
          });
          items.push({ kind: 'rule', size: TYPE.small * settings.fontScale });
        }
        const cellType = typeFor('body');
        for (const tableRow of block.rows) {
          const cells = geometry.map((entry) => {
            const size = cellType.size * (entry.column.scale ?? 1);
            return {
              layout: layoutIn(
                tableRow[entry.column.key] ?? '',
                size,
                cellType.bold,
                entry.width,
                entry.column.align === 'end' ? 'end' : readingAlign,
              ),
              offsetX: entry.offsetX,
              size,
            };
          });
          items.push({
            kind: 'tableRow',
            cells,
            // The row is as tall as its tallest cell, so an enlarged column cannot
            // overlap the row beneath it.
            size: cells.reduce((tallest, cell) => Math.max(tallest, cell.size), cellType.size),
            bold: cellType.bold,
          });
        }
        break;
      }
    }
  }

  // Paginate: a text item's height is its wrapped line count, a rule's is a
  // small fixed gap. A rule that would land at the top of a fresh page is
  // dropped so a page does not open with a stray line.
  // The totals and the footer are one group: a page that holds only a closing
  // line and a tax number, with the totals left on the page before, is a defect
  // in the same way it is in the HTML path.
  const keepFrom = items.reduce((last, item, index) => (item.kind === 'row' ? index : last), -1);
  const keepHeight =
    keepFrom >= 0 ? items.slice(keepFrom).reduce((sum, item) => sum + itemHeight(item), 0) : 0;

  const pages: Item[][] = [];
  let current: Item[] = [];
  let cursor = 0;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const height = itemHeight(item);
    const startingKeepGroup = index === keepFrom && current.length > 0 && cursor + keepHeight > contentHeight;
    if ((cursor + height > contentHeight || startingKeepGroup) && current.length > 0) {
      pages.push(current);
      current = [];
      cursor = 0;
      if (item.kind === 'rule') continue;
    }
    current.push(item);
    cursor += height;
  }
  if (current.length > 0) pages.push(current);
  if (pages.length === 0) pages.push([]);

  // Fonts are embedded before the page dictionaries so the resource names
  // resolve; the glyph sets are already complete because layout ran first.
  const writer = new PdfWriter();
  const regular = embedTrueTypeFont(writer, options.font, usedRegular, 1, options.subsetFont ?? true);
  const bold = embedTrueTypeFont(writer, options.boldFont, usedBold, 2, options.subsetFont ?? true);
  const resources = `<< /Font << /${regular.resourceName} ${regular.fontObjectId} 0 R /${bold.resourceName} ${bold.fontObjectId} 0 R >> >>`;

  const pagesId = writer.reserveId();
  const pageIds: number[] = [];
  for (const pageItems of pages) {
    const content = encodePageContent(pageItems, page.height, margin, contentWidth, regular, bold, watermarkLine);
    const contentId = writer.addStream('', content);
    const pageId = writer.addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pdfNumber(page.width)} ${pdfNumber(page.height)}] ` +
        `/Resources ${resources} /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }
  writer.setObject(
    pagesId,
    `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`,
  );
  const catalogId = writer.addObject(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const infoId = writer.addObject(
    `<< /Title ${pdfUtf16HexString(document.title)} /Producer (Smart Retail OS print service) /CreationDate (D:${pdfDate(document.issuedAt)}) >>`,
  );

  return { bytes: writer.build(catalogId, infoId), pageCount: pageIds.length, missingCodePoints: missing };
}

/** Height an item occupies on the page. */
function itemHeight(item: Item): number {
  if (item.kind === 'rule') return item.size * 0.9;
  if (item.kind === 'qr') return item.side + 6;
  if (item.kind === 'tableRow') {
    const lines = item.cells.reduce((most, cell) => Math.max(most, cell.layout.lines.length), 1);
    return lines * item.size * LEADING + item.size * 0.25;
  }
  if (item.kind === 'row') {
    const lines = Math.max(item.label.lines.length, item.value.lines.length);
    return lines * item.size * LEADING + item.size * 0.25;
  }
  return item.layout.lines.length * item.size * LEADING + item.size * 0.25;
}

/** Builds one page's content stream. */
function encodePageContent(
  items: readonly Item[],
  pageHeight: number,
  margin: number,
  contentWidth: number,
  regular: EmbeddedFont,
  bold: EmbeddedFont,
  watermark?: LayoutResult['lines'][number],
): Uint8Array {
  const parts: string[] = [];
  let cursor = 0;

  // Behind everything, on every page, before the first item is placed.
  if (watermark) parts.push(watermarkContent(watermark, pageHeight, margin, contentWidth, bold));

  for (const item of items) {
    if (item.kind === 'rule') {
      const y = pageHeight - margin - cursor - item.size * 0.45;
      parts.push(
        `0.5 w 0.45 G ${pdfNumber(margin)} ${pdfNumber(y)} m ${pdfNumber(margin + contentWidth)} ${pdfNumber(y)} l S`,
      );
      cursor += itemHeight(item);
      continue;
    }

    if (item.kind === 'qr') {
      const matrix = encodeQrMatrix(item.payload);
      const quiet = 2;
      const total = matrix.moduleCount + quiet * 2;
      const module = item.side / total;
      const originX = margin + (contentWidth - item.side) / 2;
      const originY = pageHeight - margin - cursor - item.side;
      const rects: string[] = [];
      for (let row = 0; row < matrix.moduleCount; row++) {
        for (let column = 0; column < matrix.moduleCount; column++) {
          if (!matrix.isDark(row, column)) continue;
          const x = originX + (column + quiet) * module;
          const y = originY + (total - quiet - row - 1) * module;
          rects.push(`${pdfNumber(x)} ${pdfNumber(y)} ${pdfNumber(module)} ${pdfNumber(module)} re`);
        }
      }
      parts.push(`0 g\n${rects.join('\n')}\nf`);
      cursor += itemHeight(item);
      continue;
    }

    if (item.kind === 'tableRow') {
      const font = item.bold ? bold : regular;
      const lineHeight = item.size * LEADING;
      const lines = item.cells.reduce((most, cell) => Math.max(most, cell.layout.lines.length), 1);
      for (let index = 0; index < lines; index++) {
        const baseline = pageHeight - margin - cursor - item.size * 0.95 - index * lineHeight;
        for (const cell of item.cells) {
          emitLine(parts, cell.layout.lines[index], font, item.size, margin + cell.offsetX, baseline);
        }
      }
      cursor += itemHeight(item);
      continue;
    }

    if (item.kind === 'row') {
      const font = item.bold ? bold : regular;
      const lineHeight = item.size * LEADING;
      const lines = Math.max(item.label.lines.length, item.value.lines.length);
      for (let index = 0; index < lines; index++) {
        const baseline = pageHeight - margin - cursor - item.size * 0.95 - index * lineHeight;
        emitLine(parts, item.label.lines[index], font, item.size, margin + item.labelOffsetX, baseline);
        emitLine(parts, item.value.lines[index], font, item.size, margin + item.valueOffsetX, baseline);
      }
      cursor += itemHeight(item);
      continue;
    }

    const font = item.bold ? bold : regular;
    const lineHeight = item.size * LEADING;
    for (let index = 0; index < item.layout.lines.length; index++) {
      const baseline = pageHeight - margin - cursor - item.size * 0.95 - index * lineHeight;
      emitLine(parts, item.layout.lines[index], font, item.size, margin + item.offsetX, baseline);
    }
    cursor += itemHeight(item);
  }

  return new TextEncoder().encode(parts.join('\n'));
}

/**
 * Emits one laid-out line as a positioned glyph run.
 *
 * The run is written in visual order because that is what a PDF viewer draws,
 * and the logical string is attached as `/ActualText` so copying the line out
 * of the document yields readable Arabic instead of presentation forms.
 */
function emitLine(
  parts: string[],
  line: LayoutResult['lines'][number] | undefined,
  font: EmbeddedFont,
  size: number,
  originX: number,
  baseline: number,
): void {
  if (!line || line.glyphs.length === 0) return;
  const x = originX + line.glyphs[0].x;
  const hex = line.glyphs.map((glyph) => glyph.glyphId.toString(16).padStart(4, '0').toUpperCase()).join('');
  parts.push(
    `/Span << /ActualText ${pdfUtf16HexString(line.text)} >> BDC\n` +
      `BT /${font.resourceName} ${pdfNumber(size)} Tf 1 0 0 1 ${pdfNumber(x)} ${pdfNumber(baseline)} Tm <${hex}> Tj ET\nEMC`,
  );
}

/**
 * The mark behind the page: one faint rotated line across the middle of the page.
 *
 * Drawn in a very light grey rather than with transparency, because a grey fill
 * needs no extra graphics state and prints the same from every viewer; the sheet
 * the browser prints and this file therefore show the mark at the same strength.
 */
function watermarkContent(
  line: LayoutResult['lines'][number] | undefined,
  pageHeight: number,
  margin: number,
  contentWidth: number,
  font: EmbeddedFont,
): string {
  const size = 64;
  if (!line || line.glyphs.length === 0) return '';
  const hex = line.glyphs.map((glyph) => glyph.glyphId.toString(16).padStart(4, '0').toUpperCase()).join('');
  const last = line.glyphs[line.glyphs.length - 1];
  const width = (last ? last.x : 0) + size * 0.6;
  const angle = -Math.PI / 6;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const originX = margin + contentWidth / 2 - (width / 2) * cos;
  const originY = pageHeight / 2 - (width / 2) * sin;
  return (
    `q 0.92 g BT /${font.resourceName} ${pdfNumber(size)} Tf ` +
    `${pdfNumber(cos)} ${pdfNumber(sin)} ${pdfNumber(-sin)} ${pdfNumber(cos)} ` +
    `${pdfNumber(originX)} ${pdfNumber(originY)} Tm <${hex}> Tj ET Q`
  );
}

/** PDF date string, e.g. D:20261212103000+02'00'. */
function pdfDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '20260101000000Z';
  const pad = (value: number): string => String(value).padStart(2, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absolute = Math.abs(offsetMinutes);
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}` +
    `${sign}${pad(Math.floor(absolute / 60))}'${pad(absolute % 60)}'`
  );
}
