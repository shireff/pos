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
  /**
   * One accent and one neutral (Printing.md §8). The accent is a deep teal: it
   * survives greyscale printing as a mid tone, it is not the blue of a link or
   * the red of an error, and it reads as ink rather than as decoration.
   */
  const ACCENT = '#0E4C57';
  const TINT = '#EFF4F5';
  const INK = '#11181D';
  const MUTED = '#5B6A73';
  const HAIRLINE = '#D7E0E4';
  const FAINT = '#EDF1F3';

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
  // The identity at the top of the page sits in a band of its own: the blocks
  // before the first rule, in one field of colour with room around them.
  const firstRule = blocks.findIndex((block) => block.kind === 'rule');
  const qrFrom = blocks.findIndex((block) => block.kind === 'qr');
  // The money and the fiscal code share one band at the foot of the invoice:
  // money on the reading edge, code in its reserved box on the opposite one. The
  // separators the flow puts between them are dropped inside the band.
  const moneyRow = totalsFrom >= 0 && qrFrom > totalsFrom;
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (index === 0 && firstRule > 0) rows.push('<header class="band">');
    if (index === firstRule && firstRule > 0) rows.push('</header>');
    if (moneyRow && index > totalsFrom && index < qrFrom && block.kind === 'rule') continue;
    if (moneyRow && index === totalsFrom) rows.push('<div class="money-row">');
    if (index === totalsFrom) rows.push('<div class="totals">');
    if (index === footerFrom) rows.push('<div class="footer">');
    rows.push(renderBlock(block, document, align, family));
    // The money is one object: the panel closes with the totals block, so the
    // fiscal code and the fine print are not drawn inside it.
    if (index === totalsFrom) rows.push('</div>');
    if (moneyRow && index === qrFrom) rows.push('</div>');
  }
  if (footerFrom >= 0) rows.push('</div>');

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
  /*
   * One accent and one neutral, no palette (Printing.md §8). Everything below is
   * written with logical properties so the Arabic page and the English page are
   * the same design mirrored rather than two designs that drift.
   *
   * Colour exists only on paper that can carry it: the thermal renderer shares
   * this language through type, spacing and rules, and knows nothing about
   * ACCENT or TINT.
   */
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    color: ${INK};
    font-family: '${family}';
    font-size: calc(${(10 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    line-height: 1.6;
    -webkit-font-smoothing: antialiased;
  }
  body { padding: ${verticalMarginMm}mm ${settings.marginMm}mm; }
  @media print { body { padding: 0; } }
  .doc {
    direction: ${direction};
    text-align: start;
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
    /* Pinned to the foot of the paper, and repeated by Chromium on every page,
       which is what a multi-page invoice wants: each sheet carries the shop and
       its VAT number. It costs 26mm of flow height, so the body reserves it. */
    ${pinnedFooter ? '' : '.doc { padding-bottom: 0; }'}
    .footer {
      ${pinnedFooter ? 'position: fixed;\n      bottom: 0;\n      left: 0;\n      right: 0;\n      margin-top: 0;\n      padding-top: 3mm;\n      border-top: 0.5pt solid #cfcfcf;' : `margin-top: ${sp(6)};`}
    }
  }
  p { margin: 0; }
  .center { text-align: center; }

  /* ── the header band ──────────────────────────────────────────────────────
     The shop's identity sits in its own field of colour with room around it,
     not squeezed above a table. The accent rule closes the band. */
  .band {
    background: ${TINT};
    border-bottom: 2.4pt solid ${ACCENT};
    padding: ${sp(5)} ${sp(6)} ${sp(4.5)};
    margin-bottom: ${sp(5)};
  }
  .band p { font-size: calc(${(9.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); color: ${MUTED}; }
  .band .title {
    font-size: calc(${(20 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    font-weight: 700;
    line-height: 1.2;
    letter-spacing: 0.01em;
  }
  .band .branch {
    font-size: calc(${(9.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    color: ${MUTED};
    margin-top: ${sp(1.4)};
    letter-spacing: 0.02em;
  }
  .band .small {
    font-size: calc(${(8.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    color: ${MUTED};
    margin-top: ${sp(0.6)};
  }

  /* ── the document title ───────────────────────────────────────────────────
     Second weight in the hierarchy: named in the accent, with the reference
     under it, so the page says what it is before it says what it costs. */
  .doc-title {
    font-size: calc(${(15 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    font-weight: 700;
    color: ${ACCENT};
    letter-spacing: 0.01em;
    padding-top: ${sp(1)};
    padding-bottom: ${sp(2.4)};
  }
  .rule { border: 0; border-top: 0.5pt solid ${HAIRLINE}; margin: ${sp(3)} 0; }
  /* The band closes with its own accent rule; the flow's separator under it would
     print a second line 3mm below the first. */
  header.band + hr.rule { display: none; }
  .rule:first-of-type { margin-top: 0; }

  /* ── meta: quiet label, definite value ─────────────────────────────────── */
  .row {
    display: flex;
    justify-content: space-between;
    gap: ${sp(8)};
    padding: ${sp(0.9)} 0;
    font-variant-numeric: tabular-nums;
  }
  .row > .label { color: ${MUTED}; font-size: 0.92em; letter-spacing: 0.01em; }
  .row > .value { font-variant-numeric: tabular-nums; font-weight: 700; }
  .strong { font-weight: 700; }
  .strong > .label { color: ${INK}; }

  .spacer { height: ${sp(4)}; }

  /* ── items: no boxes, no vertical rules, a generous row rhythm ─────────── */
  table { width: 100%; border-collapse: collapse; margin: ${sp(1)} 0 ${sp(3)}; }
  th, td { padding: ${sp(2.4)} ${sp(1.6)}; vertical-align: baseline; }
  th {
    font-weight: 700;
    font-size: calc(${(8.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    color: ${ACCENT};
    letter-spacing: 0.06em;
    border-bottom: 1.2pt solid ${ACCENT};
    padding-bottom: ${sp(1.6)};
    white-space: nowrap;
  }
  tbody tr td { border-bottom: 0.4pt solid ${FAINT}; }
  tbody tr:last-child td { border-bottom: 0.5pt solid ${HAIRLINE}; }
  td.num, th.num { text-align: ${direction === 'rtl' ? 'left' : 'right'}; font-variant-numeric: tabular-nums; }
  tr { break-inside: avoid; }
  th.identity {
    text-align: start;
    font-size: calc(${(8 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    font-weight: 400;
    color: ${MUTED};
    letter-spacing: 0.02em;
    border-bottom: 0;
    padding-bottom: ${sp(1)};
    white-space: normal;
  }

  /* ── the money: its own object, and the largest figure on the page ─────── */
  .totals {
    break-inside: avoid;
    page-break-inside: avoid;
    background: ${TINT};
    border-${direction === 'rtl' ? 'right' : 'left'}: 2.4pt solid ${ACCENT};
    padding: ${sp(3)} ${sp(4)};
    /* The money sits on the reading edge; the code takes the opposite one, so the
       foot of the page is balanced rather than stacked. */
    margin-${direction === 'rtl' ? 'left' : 'right'}: auto;
    width: ${paperScale < 1 ? '68%' : '56%'};
    box-sizing: border-box;
  }
  .totals .row { padding: ${sp(1)} 0; }
  .totals .row > .value { font-weight: 400; }
  .totals .row.strong {
    border-top: 1pt solid ${ACCENT};
    margin-top: ${sp(2)};
    padding-top: ${sp(2.4)};
    align-items: baseline;
  }
  .totals .row.strong > .label { color: ${INK}; font-weight: 700; font-size: 1em; }
  .totals .row.strong > .value {
    font-size: calc(${(16 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    font-weight: 700;
    color: ${INK};
    line-height: 1.15;
  }

  /* ── the fiscal code: a reserved area, never floating ──────────────────── */
  /* The band the money and the code share. It fits on one page by construction,
     so it can stay a flex row even though the document itself prints as block
     flow. */
  .money-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: ${sp(8)};
    margin-top: ${sp(4)};
    break-inside: avoid;
  }
  .money-row .totals { margin: 0; }
  .money-row .qr { margin: 0; }
  .qr {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: ${sp(1.6)};
    break-inside: avoid;
    border: 0.5pt solid ${HAIRLINE};
    padding: ${sp(2.6)};
    width: fit-content;
  }
  .qr svg { display: block; }
  .qr .small {
    font-size: calc(${(7.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    color: ${MUTED};
    letter-spacing: 0.02em;
  }

  /* ── the fine print ────────────────────────────────────────────────────── */
  .footer { break-inside: avoid; page-break-inside: avoid; margin-top: auto; padding-top: ${paperScale < 1 ? 4 : 6}mm; }
  .footer .row { padding: ${sp(0.6)} 0; }
  .footer p, .footer .small {
    font-size: calc(${(7.8 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    color: ${MUTED};
    letter-spacing: 0.02em;
  }
  .footer .row > .label, .footer .row > .value { font-size: inherit; color: ${MUTED}; }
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
