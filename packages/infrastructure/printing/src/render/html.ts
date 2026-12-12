/**
 * The A4/A5 HTML renderer (Printing.md §2.4).
 *
 * This path deliberately does *not* shape the text itself. The browser already
 * has a complete text stack — HarfBuzz-style shaping, the full Unicode
 * bidirectional algorithm, font fallback — and it gets Arabic right in a way a
 * hand-rolled renderer only approximates. So the job here is to hand the browser
 * correct input: the right `dir` and `lang`, logical-order text, and the vendored
 * font embedded so the machine needs no Arabic font installed.
 *
 * The stylesheet sets `@page size`, margins and page-break rules, so printing
 * this document (or printing it to PDF) lands on A4/A5 with the document's own
 * settings rather than whatever the browser defaults to.
 *
 * What it does *not* do: `font-family` falls back through the vendored family
 * only. It never relies on a system Arabic font, because the desktop install is
 * offline and the target machine may have none.
 */
import type { PrintDocument, PrintSettings } from '@packages/domain-printing';
import type { PrintDesign } from './flow';
import { buildFlow, totalCellText, type FlowBlock } from './flow';
import { encodeQrMatrix } from '../qr/encode';

export interface HtmlRenderOptions {
  /** Page composition: the centred shop layout, or the split corporate one. */
  readonly design?: PrintDesign;
  readonly settings: PrintSettings;
  /** Font program bytes for the regular weight. */
  readonly fontBytes: Uint8Array;
  /** Font program bytes for the bold weight. */
  readonly boldFontBytes: Uint8Array;
  /** Family name to declare; defaults to the vendored print font. */
  readonly fontFamily?: string;
}

const DEFAULT_FAMILY = 'PrintArabic';

/**
 * Type scale for A5.
 *
 * A5 carries the same document on less paper, so its type is smaller. This is a
 * fit-a-typical-invoice scale (a dozen lines on one page), **not** shrink-to-fit:
 * a long invoice is allowed to run to a second page, which repeats the document
 * identity and the column headings, rather than shrinking until the reader
 * cannot read it. Verified at thirty lines through a real Chrome print
 * (Printing.md §2.4).
 */
const A5_TYPE_SCALE = 0.78;

/** Encodes bytes as base64 without depending on Buffer or btoa. */
export function toBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const byte1 = bytes[i];
    const byte2 = i + 1 < bytes.length ? bytes[i + 1] : undefined;
    const byte3 = i + 2 < bytes.length ? bytes[i + 2] : undefined;
    out += alphabet[byte1 >> 2];
    out += alphabet[((byte1 & 0x03) << 4) | ((byte2 ?? 0) >> 4)];
    out += byte2 === undefined ? '=' : alphabet[((byte2 & 0x0f) << 2) | ((byte3 ?? 0) >> 6)];
    out += byte3 === undefined ? '=' : alphabet[byte3 & 0x3f];
  }
  return out;
}

/** Escapes text for HTML. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Renders the document as a self-contained printable HTML page. */
export function renderHtml(document: PrintDocument, options: HtmlRenderOptions): string {
  const { settings } = options;
  const family = options.fontFamily ?? DEFAULT_FAMILY;
  const direction = document.direction;
  const align = direction === 'rtl' ? 'right' : 'left';
  const blocks = buildFlow(document, {
    showSku: settings.showSku,
    showTaxRegistration: settings.showTaxRegistration,
    footerLines: settings.footerLines,
    design: options.design,
  });

  const paperScale = document.paper === 'A5' ? A5_TYPE_SCALE : 1;
  // Generous margins are part of the look, and they must match between the page
  // box and the document's own height or the footer spills onto a second page.
  const verticalMarginMm = document.paper === 'A5' ? 14 : 18;
  /**
   * Vertical spacing on the page, in millimetres, at this paper size. The type
   * already scales with paperScale; the rhythm has to scale with it too, or an
   * A5 page keeps A4's margins and padding around smaller type and comes out
   * taller than the paper. This is what made a short A5 invoice run to a second
   * page after the type scale was reduced.
   */
  const sp = (value: number): string => `${(value * paperScale).toFixed(2)}mm`;
  /**
   * A pinned footer band reserves this much height from the flow. A4 has the
   * room; A5 does not, so the footer flows there instead of taking the page.
   */
  const pinnedFooter = document.paper === 'A4';

  const rows: string[] = [];
  // The totals sit under the table they summarise; the footer is anchored to the
  // bottom of the paper. Both are unbreakable groups, so neither can be left as a
  // lone line on a page, and a short invoice does not open a hole between the
  // last row and the totals.
  const totalsFrom = blocks.reduce((last, block, index) => (block.kind === 'totals' ? index : last), -1);
  const footerFrom = blocks.reduce(
    (first, block, index) => (index > totalsFrom && block.kind === 'text' ? (first === -1 ? index : first) : first),
    -1,
  );
  for (let index = 0; index < blocks.length; index++) {
    if (index === totalsFrom) rows.push('<div class="totals">');
    if (index === footerFrom) rows.push('</div><div class="footer">');
    rows.push(renderBlock(blocks[index], document, align, family));
  }
  if (footerFrom >= 0) rows.push('</div>');
  if (totalsFrom >= 0) rows.push('</div>');

  const regularSrc = `data:font/ttf;base64,${toBase64(options.fontBytes)}`;
  const boldSrc = `data:font/ttf;base64,${toBase64(options.boldFontBytes)}`;

  return `<!DOCTYPE html>
<html dir="${direction}" lang="${document.locale}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(document.title)}${document.reference ? ` — ${escapeHtml(document.reference)}` : ''}</title>
<style>
  @font-face {
    font-family: '${family}';
    src: url('${regularSrc}') format('truetype');
    font-weight: 400;
    font-style: normal;
  }
  @font-face {
    font-family: '${family}';
    src: url('${boldSrc}') format('truetype');
    font-weight: 700;
    font-style: normal;
  }
  @page {
    size: ${document.paper};
    margin: ${verticalMarginMm}mm ${settings.marginMm}mm;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    color: #111;
    font-family: '${family}';
    font-size: ${(10 * settings.fontScale * paperScale).toFixed(2)}pt;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
  }
  /* The document fills the page so the footer can sit at the bottom of the paper
     instead of floating under the last line. */
  body { padding: ${verticalMarginMm}mm ${settings.marginMm}mm; }
  @media print { body { padding: 0; } }
  .doc {
    direction: ${direction};
    text-align: ${align};
    display: flex;
    flex-direction: column;
    min-height: calc(100vh - ${verticalMarginMm * 2 + 6}mm);
  }
  @media print {
    /* Chromium fragments flex containers badly (it moves a whole break-inside:
       avoid group to the next page even when it fits), so the printed document
       is normal block flow. The footer is then pinned to the foot of the paper
       with a fixed band, which Chromium repeats on every printed page. */
    .doc { display: block; min-height: 0; }
    /* The footer is pinned to the foot of the paper, and Chromium repeats a
       fixed band on every printed page, which is what a multi-page invoice
       wants: each sheet carries the shop and its VAT number. Pinning costs the
       flow the height of the band, so the body reserves it. Where that
       reservation would push the document onto a second page the footer flows
       instead: a footer under the totals is a nicety lost, a second page
       carrying the totals is a defect. */
    ${pinnedFooter ? '' : '.doc { padding-bottom: 0; }'}
    .footer {
      ${pinnedFooter ? 'position: fixed;\n      bottom: 0;\n      left: 0;\n      right: 0;\n      margin-top: 0;\n      padding-top: 3mm;\n      border-top: 0.5pt solid #cfcfcf;' : `margin-top: ${sp(6)};`}
    }
  }
  p { margin: 0; }
  .center { text-align: center; }

  /* Letterhead: one name, one line of contact detail, one hairline. */
  .title { font-size: calc(${(19 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); font-weight: 700; line-height: 1.25; }
  .branch { font-size: calc(${(10.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); color: #333; margin-top: ${sp(1.2)} }
  .small { font-size: calc(${(8.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); color: #555; }
  .doc-title {
    font-size: calc(${(12 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    font-weight: 700;
    padding-top: ${sp(4)}
    padding-bottom: ${sp(1.5)}
  }
  .rule { border: 0; border-top: 0.5pt solid #b3b3b3; margin: ${sp(3)} 0; }
  .rule:first-of-type { margin-top: ${sp(2.5)} }

  /* Label/value lines: the label is quiet, the value carries the weight. */
  .row {
    display: flex;
    /* The layout may enlarge a row (a total, a cashier line); --s carries it. */
    font-size: calc(${(10 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    justify-content: space-between;
    gap: ${sp(8)}
    padding: ${sp(0.7)} 0;
    font-variant-numeric: tabular-nums;
  }
  .row > .label { color: #444; }
  .row > .value { font-variant-numeric: tabular-nums; }
  .strong { font-weight: 700; }
  .strong > .label { color: #111; }

  .spacer { height: ${(4 * settings.fontScale).toFixed(1)}mm; }

  /* Tables: no boxes. A hairline under the head and a generous row rhythm. */
  table { width: 100%; border-collapse: collapse; margin: ${sp(1)} 0 ${sp(2)}; }
  th, td { padding: ${sp(1.5)} 1.5mm; vertical-align: baseline; }
  th {
    font-weight: 700;
    font-size: calc(${(8.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    color: #333;
    border-bottom: 0.5pt solid #b3b3b3;
    padding-bottom: ${sp(1)}
  }
  tbody tr td { border-bottom: 0.4pt solid #e6e6e6; font-size: calc(${(10 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); }
  tbody tr:last-child td { border-bottom: 0.5pt solid #b3b3b3; }
  td.num, th.num { text-align: ${direction === 'rtl' ? 'left' : 'right'}; font-variant-numeric: tabular-nums; }
  tr { break-inside: avoid; }
  th.identity {
    text-align: ${direction === 'rtl' ? 'right' : 'left'};
    font-size: ${(8 * settings.fontScale * paperScale).toFixed(2)}pt;
    font-weight: 400;
    color: #666;
    border-bottom: 0;
    padding-bottom: ${sp(1.5)}
  }

  /* Totals sit under the table; the footer is anchored to the foot of the page. */
  .totals { break-inside: avoid; page-break-inside: avoid; }
  .totals .row { padding: ${sp(0.9)} 0; }
  .totals .row.strong {
    border-top: 0.5pt solid #b3b3b3;
    margin-top: ${sp(1.2)}
    padding-top: ${sp(1.8)}
    font-size: calc(${(11.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
  }
  .footer { break-inside: avoid; page-break-inside: avoid; margin-top: auto; padding-top: ${paperScale < 1 ? 4 : 6}mm; }
  .footer .row { padding: ${sp(0.6)} 0; }
  .qr { display: flex; flex-direction: column; align-items: center; gap: ${sp(1.5)} break-inside: avoid; padding: ${sp(2)} 0; }
  .qr svg { display: block; }
  .qr .small { font-size: ${(7.5 * settings.fontScale * paperScale).toFixed(2)}pt; color: #666; }
</style>
</head>
<body>
<div class="doc">
${rows.join('\n')}
</div>
</body>
</html>`;
}

/**
 * Renders the ZATCA QR as inline SVG.
 *
 * SVG rather than a raster image: it is vector, so the code stays sharp at any
 * print resolution and the file carries no second copy of the pixels. The quiet
 * zone is included because a QR without one is harder for a scanner to find.
 */
function renderQrSvg(payload: string, caption: string | undefined, sizePx: number): string {
  const matrix = encodeQrMatrix(payload);
  const quiet = 4;
  const total = matrix.moduleCount + quiet * 2;
  const rects: string[] = [];
  for (let row = 0; row < matrix.moduleCount; row++) {
    for (let column = 0; column < matrix.moduleCount; column++) {
      if (!matrix.isDark(row, column)) continue;
      rects.push(`<rect x="${column + quiet}" y="${row + quiet}" width="1" height="1"/>`);
    }
  }
  const captionHtml = caption ? `<div class="small center">${escapeHtml(caption)}</div>` : '';
  return (
    `<div class="qr">` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges">` +
    `<rect width="${total}" height="${total}" fill="#fff"/>` +
    `<g fill="#000">${rects.join('')}</g>` +
    `</svg>${captionHtml}</div>`
  );
}

/** Renders one flow block to HTML. */
/** The inline custom property that carries a field's size multiplier. */
function scaleStyle(scale: number | undefined): string {
  return scale && scale !== 1 ? ` style="--s:${scale}"` : '';
}

function renderBlock(block: FlowBlock, document: PrintDocument, align: string, _family: string): string {
  switch (block.kind) {
    case 'text': {
      const emphasisClass =
        block.emphasis === 'title'
          ? 'title'
          : block.emphasis === 'bold'
            ? 'doc-title'
            : block.emphasis === 'small'
              ? 'small'
              : '';
      // Every block that asks to be centred must carry the class, not just the
      // title: the branch line, the closing line and the licence line are centred
      // on the printed receipt and must be centred here too, or the same document
      // looks different depending on which path printed it.
      const classes = [emphasisClass, block.align === 'center' ? 'center' : ''].filter(Boolean).join(' ');
      const declarations: string[] = [];
      if (block.align !== 'center') {
        declarations.push(
          `text-align:${block.align === 'end' ? (align === 'right' ? 'right' : 'left') : align === 'right' ? 'left' : 'right'}`,
        );
      }
      if (block.scale && block.scale !== 1) declarations.push(`--s:${block.scale}`);
      const style = declarations.length > 0 ? ` style="${declarations.join(';')}"` : '';
      return `<p class="${classes}"${style}>${escapeHtml(block.text)}</p>`;
    }
    case 'row':
      return `<div class="row${block.strong ? ' strong' : ''}"${scaleStyle(block.scale)}><span class="label">${escapeHtml(block.label)}</span><span class="value">${escapeHtml(block.value)}</span></div>`;
    case 'rule':
      return '<hr class="rule">';
    case 'spacer':
      return '<div class="spacer"></div>';
    case 'qr':
      // A5 gives the code 84px (about 22mm) instead of 106px (about 28mm): both
      // are far above the 0.4mm module floor, and the shorter page needs the room.
      return renderQrSvg(block.payload, block.caption, document.paper === 'A5' ? 84 : 106);
    case 'totals':
      return block.rows
        .map((total) => {
          const strong = total.kind === 'grand-total' || total.bold === true ? ' strong' : '';
          return `<div class="row${strong}"${scaleStyle(total.scale)}><span class="label">${escapeHtml(total.label)}</span><span class="value">${escapeHtml(totalCellText(total, document))}</span></div>`;
        })
        .join('\n');
    case 'table': {
      // The document identity rides in the table head because a head repeats on
      // every printed page. A second page that shows only column headings leaves
      // the reader unable to tell which invoice it belongs to.
      const identity = [
        document.reference ? escapeHtml(document.reference) : '',
        escapeHtml(document.title),
      ]
        .filter(Boolean)
        .join(' · ');
      const header = block.showHeader
        ? `<thead><tr><th class="identity" colspan="${block.columns.length}">${identity}</th></tr>` +
          `<tr>${block.columns
            .map(
              (column) =>
                `<th class="${column.align === 'end' ? 'num' : ''}"${scaleStyle(column.scale)}>${escapeHtml(column.label)}</th>`,
            )
            .join('')}</tr></thead>`
        : '';
      const body = block.rows
        .map(
          (row) =>
            `<tr>${block.columns
              .map(
                (column) =>
                  `<td class="${column.align === 'end' ? 'num' : ''}"${scaleStyle(column.scale)}>${escapeHtml(row[column.key] ?? '')}</td>`,
              )
              .join('')}</tr>`,
        )
        .join('');
      return `<table>${header}<tbody>${body}</tbody></table>`;
    }
  }
}
