/**
 * The A4/A5 sheet drawn into PDF items, from the same `SheetModel` the HTML path
 * draws.
 *
 * A shop prints whichever path its machine takes, so the two paths must produce
 * the same document: the same two-column header band, the same navy grand-total
 * bar, the same section headings and closing box. The colours and the measures
 * come from `theme.ts`, and the structure from `buildSheet`, so neither renderer
 * can drift without the other noticing.
 */
import type { PrintDocument } from '@packages/domain-printing';
import type { LayoutResult } from '../text/layout';
import type { FlowEmphasis, SheetModel } from './flow';
import { PRINT_THEME } from './theme';

/** One drawing instruction inside a band, positioned from the band's top-left. */
export type BandOp =
  | {
      readonly type: 'rect';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly color: string;
    }
  | {
      readonly type: 'text';
      readonly layout: LayoutResult;
      readonly x: number;
      readonly y: number;
      readonly size: number;
      readonly color: string;
      readonly bold: boolean;
    }
  | {
      readonly type: 'rule';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly color: string;
      readonly thickness: number;
    };

/** A block of the sheet drawn as one unit, so it cannot be split by a page break. */
export interface SheetBandItem {
  readonly kind: 'band';
  readonly height: number;
  readonly ops: readonly BandOp[];
}

export interface SheetDrawContext {
  readonly document: PrintDocument;
  readonly contentWidth: number;
  readonly rtl: boolean;
  readonly typeFor: (emphasis: FlowEmphasis, scale?: number) => { size: number; bold: boolean };
  readonly layoutIn: (
    text: string,
    size: number,
    bold: boolean,
    width: number,
    align: 'start' | 'end' | 'center',
  ) => LayoutResult;
  readonly push: (item: SheetBandItem) => void;
}

/** The reading edge of the content box, in points from its left side. */
function readingEdgeX(rtl: boolean, contentWidth: number): number {
  return rtl ? contentWidth : 0;
}

/**
 * The header band: the shop at the reading edge, the chip and the two header
 * pairs at the other one.
 */
export function headerBand(ctx: SheetDrawContext, sheet: SheetModel): SheetBandItem {
  const { contentWidth, rtl, typeFor, layoutIn } = ctx;
  const ops: BandOp[] = [];
  const gap = 10;
  const half = (contentWidth - gap) / 2;

  const shopSize = typeFor('title').size;
  const shopLayout = layoutIn(sheet.shopName, shopSize, true, half, rtl ? 'end' : 'start');
  const lineSize = typeFor('small').size;
  const lineLayout = sheet.shopLine
    ? layoutIn(sheet.shopLine, lineSize, false, half, rtl ? 'end' : 'start')
    : undefined;

  const chipSize = typeFor('small').size;
  const chipText = layoutIn(sheet.chip, chipSize, true, contentWidth, 'start');
  const chipWidth = (chipText.lines[0]?.width ?? chipSize) + 12;
  const chipHeight = chipSize * 1.9;

  const pairCaptionSize = typeFor('small').size * 0.95;
  const pairValueSize = typeFor('body').size;
  const pairWidth = Math.min(half / 2, contentWidth / 4);
  const pairLayouts = sheet.headerPairs.slice(0, 2).map((pair) => ({
    caption: layoutIn(pair.label, pairCaptionSize, false, pairWidth, rtl ? 'end' : 'start'),
    value: layoutIn(pair.value, pairValueSize, true, pairWidth, rtl ? 'end' : 'start'),
  }));
  const pairsHeight = pairCaptionSize * 1.2 + pairValueSize * 1.35;

  const shopHeight = shopLayout.lines.length * shopSize * 1.1 + (lineLayout ? lineLayout.lines.length * lineSize * 1.6 : 0);
  const rightHeight = chipHeight + (pairLayouts.length > 0 ? 6 + pairsHeight : 0);
  const height = Math.max(shopHeight, rightHeight) + 10;

  // The shop, at the reading edge.
  const shopX = rtl ? contentWidth - half : 0;
  let y = 0;
  for (const line of shopLayout.lines) {
    ops.push({ type: 'text', layout: { ...shopLayout, lines: [line] }, x: shopX, y, size: shopSize, color: PRINT_THEME.navy, bold: true });
    y += shopSize * 1.1;
  }
  if (lineLayout) {
    for (const line of lineLayout.lines) {
      ops.push({ type: 'text', layout: { ...lineLayout, lines: [line] }, x: shopX, y: y + 1, size: lineSize, color: PRINT_THEME.grey, bold: false });
      y += lineSize * 1.6;
    }
  }

  // The chip, then the pairs under it, at the opposite edge.
  const chipX = rtl ? 0 : contentWidth - chipWidth;
  ops.push({ type: 'rect', x: chipX, y: 0, width: chipWidth, height: chipHeight, color: PRINT_THEME.tint });
  ops.push({
    type: 'text',
    layout: { ...chipText, lines: chipText.lines.slice(0, 1) },
    x: chipX + 6,
    y: chipHeight / 2 - chipSize * 0.36,
    size: chipSize,
    color: PRINT_THEME.strong,
    bold: true,
  });

  // The pairs fill the opposite half from the outside in, so they never sit under
  // the shop's own line.
  let pairY = chipHeight + 6;
  pairLayouts.forEach((pair, column) => {
    const x = rtl ? column * pairWidth : contentWidth - pairWidth * (column + 1);
    ops.push({ type: 'text', layout: pair.caption, x, y: pairY, size: pairCaptionSize, color: PRINT_THEME.grey, bold: false });
    ops.push({
      type: 'text',
      layout: pair.value,
      x,
      y: pairY + pairCaptionSize * 1.2,
      size: pairValueSize,
      color: PRINT_THEME.navy,
      bold: true,
    });
  });

  // The hairline under the whole band.
  ops.push({ type: 'rule', x: 0, y: height - 1, width: contentWidth, color: PRINT_THEME.hairline, thickness: 0.5 });
  return { kind: 'band', height, ops };
}

/** The title, at the reading edge. */
export function titleBand(ctx: SheetDrawContext, sheet: SheetModel): SheetBandItem {
  const { contentWidth, rtl, typeFor, layoutIn } = ctx;
  const size = typeFor('title').size;
  const layout = layoutIn(sheet.title, size, true, contentWidth, rtl ? 'end' : 'start');
  const height = layout.lines.length * size * 1.15 + 10;
  const ops: BandOp[] = layout.lines.map((line, index) => ({
    type: 'text' as const,
    layout: { ...layout, lines: [line] },
    x: 0,
    y: 6 + index * size * 1.15,
    size,
    color: PRINT_THEME.navy,
    bold: true,
  }));
  return { kind: 'band', height, ops };
}

/** The pairs under the title: two columns, caption above value, a hairline under each row. */
export function pairsBand(ctx: SheetDrawContext, pairs: SheetModel['bodyPairs']): SheetBandItem | undefined {
  if (pairs.length === 0) return undefined;
  const { contentWidth, rtl, typeFor, layoutIn } = ctx;
  const columns = pairs.length > 1 ? 2 : 1;
  const columnWidth = contentWidth / columns;
  const captionSize = typeFor('small').size * 0.95;
  const valueSize = typeFor('body').size;
  const rowHeight = captionSize * 1.25 + valueSize * 1.4 + 8;
  const rows = Math.ceil(pairs.length / columns);
  const ops: BandOp[] = [];

  pairs.forEach((pair, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const x = rtl ? contentWidth - columnWidth * (column + 1) : columnWidth * column;
    const y = row * rowHeight;
    ops.push({
      type: 'text',
      layout: layoutIn(pair.label, captionSize, false, columnWidth - 6, rtl ? 'end' : 'start'),
      x,
      y,
      size: captionSize,
      color: PRINT_THEME.grey,
      bold: false,
    });
    ops.push({
      type: 'text',
      layout: layoutIn(pair.value, valueSize, true, columnWidth - 6, rtl ? 'end' : 'start'),
      x,
      y: y + captionSize * 1.25,
      size: valueSize,
      color: PRINT_THEME.navy,
      bold: true,
    });
    ops.push({
      type: 'rule',
      x,
      y: y + rowHeight - 2,
      width: columnWidth - (columns > 1 ? 10 : 0),
      color: PRINT_THEME.hairline,
      thickness: 0.5,
    });
  });

  return { kind: 'band', height: rows * rowHeight + 4, ops };
}

/** The table's header row: a light fill with small dark labels, as the sheet draws it. */
export function tableHeaderBand(
  ctx: SheetDrawContext,
  columns: ReadonlyArray<{ key: string; label: string; weight: number; align?: 'start' | 'end'; offsetX: number; width: number }>,
): SheetBandItem {
  const { typeFor, layoutIn } = ctx;
  const size = typeFor('small').size;
  const height = size * 2.1;
  const ops: BandOp[] = [
    { type: 'rect', x: 0, y: 0, width: ctx.contentWidth, height, color: PRINT_THEME.tint },
  ];
  for (const column of columns) {
    ops.push({
      type: 'text',
      layout: layoutIn(column.label, size, true, column.width, 'center'),
      x: column.offsetX,
      y: height / 2 - size * 0.36,
      size,
      color: PRINT_THEME.navy,
      bold: true,
    });
  }
  return { kind: 'band', height: height + 4, ops };
}

/** The footer line: one small grey line of cells, under its hairline. */
export function footerBand(ctx: SheetDrawContext, cells: readonly string[]): SheetBandItem {
  const { contentWidth, rtl, typeFor, layoutIn } = ctx;
  const size = typeFor('small').size;
  const shown = cells.filter((cell) => cell.trim() !== '');
  const width = shown.length > 0 ? contentWidth / shown.length : contentWidth;
  const height = size * 2.2;
  const ops: BandOp[] = [
    { type: 'rule', x: 0, y: 0, width: contentWidth, color: PRINT_THEME.hairline, thickness: 0.5 },
  ];
  shown.forEach((cell, index) => {
    const x = rtl ? contentWidth - width * (index + 1) : width * index;
    ops.push({
      type: 'text',
      layout: layoutIn(cell, size, false, width - 4, rtl ? 'end' : 'start'),
      x,
      y: 6,
      size,
      color: PRINT_THEME.grey,
      bold: false,
    });
  });
  return { kind: 'band', height, ops };
}
