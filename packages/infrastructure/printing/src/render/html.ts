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
import { buildFlow, documentWatermark, totalCellText, type FlowBlock } from './flow';
import { encodeQrMatrix } from '../qr/encode';
import { labelsFor } from '@packages/domain-printing';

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
  const flowOptions = {
    showSku: settings.showSku,
    showTaxRegistration: settings.showTaxRegistration,
    footerLines: settings.footerLines,
    design: options.design,
  };
  const blocks = buildFlow(document, flowOptions);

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
   * Sampled from the owner's reference sheets (Printing.md §9.2): one strong blue,
   * a navy for text, a light fill, a hairline and a fainter row rule, on white.
   */
  const STRONG = '#0B6A9C';
  const NAVY = '#123A55';
  const TINT = '#E8F1F7';
  const GREY = '#6B7A85';
  const INK = NAVY;
  const MUTED = GREY;
  const HAIRLINE = '#D7E0E4';
  const FAINT = '#EDF1F3';

  /**
   * The sheet is three bands (Printing.md §9.4): a fixed top, a middle that takes
   * whatever height is left, and end matter anchored to the foot. A three-line
   * invoice has its empty space under the items rather than after the money, and a
   * long one consumes that space instead of pushing the totals off the page.
   */
  const firstRule = blocks.findIndex((block) => block.kind === 'rule');
  const tableFrom = blocks.findIndex((block) => block.kind === 'table');
  const totalsFrom = blocks.findIndex((block) => block.kind === 'totals');
  const qrFrom = blocks.findIndex((block) => block.kind === 'qr');

  const headerTexts = blocks.slice(0, firstRule >= 0 ? firstRule : 0).filter((block) => block.kind === 'text');
  const metaRows = blocks.slice(0, tableFrom >= 0 ? tableFrom : blocks.length).filter((block) => block.kind === 'row');

  const endBlocks = blocks.slice(totalsFrom >= 0 ? totalsFrom : blocks.length);
  const footerBlocks = blocks.slice(
    blocks.findIndex((block, index) => index > (qrFrom >= 0 ? qrFrom : totalsFrom) && block.kind === 'text'),
  ).filter((block) => block.kind === 'text');

  const textOf = (block: (typeof blocks)[number]): string => (block.kind === 'text' ? block.text : '');
  const titleBlock = blocks.find((block) => block.kind === 'text' && block.emphasis === 'bold');
  const shopName = headerTexts.length > 0 ? textOf(headerTexts[0]) : document.company.companyName;
  // One line of metadata, separated by space rather than punctuation, as the
  // reference sheets have it.
  const shopLine = headerTexts.slice(1).map(textOf).filter(Boolean).join('   ');
  const headerPairs = metaRows.slice(0, 2);
  const bodyPairs = metaRows.slice(2);
  const labels = labelsFor(document.locale);
  const kindLabel =
    document.kind === 'invoice-a4' || document.kind === 'invoice-a5'
      ? labels.invoiceTitle
      : document.kind === 'report'
        ? labels.reportTitle
        : labels.receiptTitle;

  const pair = (label: string, value: string): string =>
    `<div class="pair"><span class="cap">${escapeHtml(label)}</span><span class="val">${escapeHtml(value)}</span></div>`;
  const rowPair = (block: (typeof blocks)[number]): string =>
    block.kind === 'row' ? pair(block.label, block.value) : '';

  const totalsBlock = endBlocks.find((block) => block.kind === 'totals');
  const qrBlock = endBlocks.find((block) => block.kind === 'qr');
  // Everything the header, the title, the end matter and the footer do not
  // consume is the body: the items table and any block a template adds (a note, a
  // section heading). Dropping them would silently lose a field the shop added.
  const consumed = new Set<unknown>([...headerTexts, ...metaRows, titleBlock, totalsBlock, qrBlock, ...footerBlocks]);
  // A section belongs under the totals, not in the items region: the reference
  // sheet reads total, then notes, then payment, then the closing box (§9.1).
  const sectionBlocks = blocks.filter((block) => block.kind === 'section');
  const thanksBlock = blocks.find((block) => block.kind === 'thanks');
  const middleBlocks = blocks.filter(
    // A rule with nothing between it and the next band is a stray line: the bands
    // carry their own hairlines (Printing.md §9.1).
    (block) => !consumed.has(block) && block.kind !== 'rule' && block.kind !== 'section' && block.kind !== 'thanks',
  );

  const sheet = [
    '<header class="band">',
    `<div class="band-id"><p class="shop">${escapeHtml(shopName)}</p>`,
    shopLine ? `<p class="shop-line">${escapeHtml(shopLine)}</p>` : '',
    '</div>',
    '<div class="band-side">',
    `<span class="chip">${escapeHtml(kindLabel)}</span>`,
    `<div class="band-pairs">${headerPairs.map(rowPair).join('')}</div>`,
    '</div>',
    '</header>',
    '<div class="title-block">',
    `<h1 class="doc-title">${escapeHtml(document.title)}</h1>`,
    bodyPairs.length > 0
      ? `<div class="pairs${bodyPairs.length === 1 ? ' single' : ''}">${bodyPairs.map(rowPair).join('')}</div>`
      : '',
    '</div>',
    '<div class="middle">',
    middleBlocks.map((block) => renderBlock(block, document, align, family)).join('\n'),
    '</div>',
    '<div class="bottom">',
    totalsBlock ? `<div class="totals">${renderBlock(totalsBlock, document, align, family)}</div>` : '',
    sectionBlocks.map((block) => renderBlock(block, document, align, family)).join('\n'),
    thanksBlock ? renderBlock(thanksBlock, document, align, family) : '',
    qrBlock ? `<div class="code-box">${renderBlock(qrBlock, document, align, family)}</div>` : '',
    '<footer class="footer">',
    footerBlocks.map((block) => renderBlock(block, document, align, family)).join('\n'),
    '</footer>',
    '</div>',
  ]
    .filter(Boolean)
    .join('\n');

  // The layout decides whether the sheet carries a mark; the renderer only draws it.
  const watermark = documentWatermark(document, flowOptions);

  const regularSrc = `data:font/ttf;base64,${toBase64(options.fontBytes)}`;
  const boldSrc = `data:font/ttf;base64,${toBase64(options.boldFontBytes)}`;

  return `<!DOCTYPE html>
<html dir="${direction}" lang="${document.locale}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(document.title)}${document.reference ? ` — ${escapeHtml(document.reference)}` : ''}</title>
<style>
  @font-face { font-family: '${family}'; src: url('${regularSrc}') format('truetype'); font-weight: 400; font-style: normal; }
  @font-face { font-family: '${family}'; src: url('${boldSrc}') format('truetype'); font-weight: 700; font-style: normal; }
  @page { size: ${document.paper}; margin: ${verticalMarginMm}mm ${settings.marginMm}mm; }

  /*
   * The reference design (Printing.md §9): one strong blue, a navy for text, two
   * very light fills, on white. Every property is logical, so the Arabic sheet and
   * the English sheet are one design mirrored.
   *
   * Colour is paper-only: the thermal renderer shares the language through type,
   * spacing and rules and knows nothing about these values.
   */
  html, body {
    margin: 0; padding: 0; background: #fff; color: ${NAVY};
    font-family: '${family}';
    font-size: calc(${(9.8 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    line-height: 1.5; -webkit-font-smoothing: antialiased;
  }
  body { padding: ${verticalMarginMm}mm ${settings.marginMm}mm; }
  @media print { body { padding: 0; } }

  /* The bar across the very top, edge to edge: the only thing that touches the
     paper edge. Fixed, so it repeats on every printed page. */
  body::before {
    content: '';
    position: fixed;
    top: 0; left: 0; right: 0;
    height: 2.6mm;
    background: ${STRONG};
  }

  /* Three bands: fixed top, growing middle, anchored end matter. */
  .doc {
    direction: ${direction}; text-align: start;
    display: flex; flex-direction: column;
    min-height: calc(100vh - ${verticalMarginMm * 2 + 5}mm);
  }
  /* The items region takes its natural height and the end matter is pushed to the
     foot with an auto margin. That leaves the free space *between the items and
     the money*, which is what the owner asked for, and it does not grow the sheet
     past the page the way a growing middle did: a long basket simply flows on and
     the auto margin collapses to nothing. */
  .middle { flex: 0 0 auto; }
  .bottom { margin-top: auto; break-inside: avoid; }
  p { margin: 0; }
  .center { text-align: center; }

  /* ── header band: identity on the reading edge, kind and numbers opposite ── */
  .band {
    display: flex; justify-content: space-between; align-items: flex-start;
    gap: ${sp(8)}; padding: ${sp(4.5)} 0 ${sp(3.5)};
    border-bottom: 0.5pt solid ${HAIRLINE};
  }
  .shop { font-size: calc(${(17 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); font-weight: 700; color: ${NAVY}; line-height: 1.2; }
  .shop-line { font-size: calc(${(8 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); color: ${GREY}; margin-top: ${sp(1.4)}; }
  .band-side { text-align: end; }
  .chip {
    display: inline-block; background: ${TINT}; color: ${STRONG};
    font-size: calc(${(8.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    font-weight: 700; padding: ${sp(0.8)} ${sp(2.2)}; border-radius: ${sp(0.6)};
  }
  .band-pairs { display: flex; gap: ${sp(6)}; margin-top: ${sp(2.4)}; justify-content: flex-end; }

  /* ── label above value, never two columns of equal weight ──────────────── */
  .pair { display: flex; flex-direction: column; gap: ${sp(0.5)}; }
  .pair .cap { font-size: calc(${(7.6 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); color: ${GREY}; letter-spacing: 0.03em; }
  .pair .val { font-size: calc(${(9.6 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); font-weight: 700; color: ${NAVY}; font-variant-numeric: tabular-nums; }

  .title-block { padding-top: ${sp(2.4)}; }
  .doc-title { margin: 0; font-size: calc(${(19 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); font-weight: 700; color: ${NAVY}; letter-spacing: 0.005em; }
  .pairs {
    display: grid; grid-template-columns: 1fr 1fr; column-gap: ${sp(10)};
    margin-top: ${sp(2.4)};
  }
  .pairs .pair { padding: ${sp(1.3)} 0; border-bottom: 0.5pt solid ${HAIRLINE}; }
  .pairs.single { grid-template-columns: 1fr; }

  /* ── the closing line in its own box: light fill, accent rule on the edge ─ */
  .thanks {
    margin-top: ${sp(2.6)}; background: ${TINT}; padding: ${sp(1.8)} ${sp(3)};
    border-inline-start: 2pt solid ${STRONG};
  }
  .thanks-title { margin: 0; color: ${STRONG}; font-weight: 700; font-size: calc(${(10 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); }

  /* ── the mark behind the page, when the shop switched it on ─────────────── */
  .watermark {
    position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
    transform: rotate(-30deg); font-size: ${Math.round(64 * paperScale)}pt; font-weight: 700;
    color: ${STRONG}; opacity: 0.06; pointer-events: none; z-index: 0; white-space: nowrap;
  }
  .doc { position: relative; z-index: 1; }

  /* ── a section heading, with the reference's short accent under the word ─ */
  .section-heading {
    margin: ${sp(2.4)} 0 0;
    font-size: calc(${(10.5 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    font-weight: 700; color: ${NAVY};
  }
  .section-heading > span {
    display: inline-block; padding-bottom: ${sp(0.9)};
    border-bottom: 1.6pt solid ${STRONG};
  }
  .section { break-inside: avoid; page-break-inside: avoid; }

  /* A label and its value at opposite edges of one line. The rule went missing in
     the rewrite, which printed "Subtotal223.50" with the two jammed together. */
  .row {
    display: flex; justify-content: space-between; align-items: baseline;
    gap: ${sp(8)}; padding: ${sp(1)} 0;
    font-variant-numeric: tabular-nums;
  }
  .row > .label { color: ${GREY}; font-size: 0.92em; }
  .row > .value { color: ${NAVY}; font-variant-numeric: tabular-nums; }

  .rule { border: 0; border-top: 0.5pt solid ${HAIRLINE}; margin: ${sp(3)} 0; }
  .spacer { height: ${sp(4)}; }

  /* ── items: light-filled head, hairline rows, nothing else ─────────────── */
  table { width: 100%; border-collapse: collapse; margin: ${sp(2.4)} 0 0; }
  th, td { padding: ${sp(1.1)} ${sp(1.6)}; vertical-align: baseline; }
  thead th {
    background: ${TINT}; color: ${NAVY};
    font-size: calc(${(8.4 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    font-weight: 700; text-align: center; white-space: nowrap;
  }
  thead th.identity { background: transparent; color: ${GREY}; font-weight: 400; text-align: start; padding-bottom: ${sp(1.2)}; white-space: normal; }
  tbody tr td { border-bottom: 0.4pt solid ${FAINT}; }
  td.num, th.num { text-align: center; font-variant-numeric: tabular-nums; }
  /* A line broken in half is what makes a multi-page invoice look broken. */
  tr { break-inside: avoid; page-break-inside: avoid; }

  /* ── the money: subtotal line, then the navy bar ───────────────────────── */
  .totals { break-inside: avoid; page-break-inside: avoid; margin-top: ${sp(1.8)}; }
  .totals .row { padding: ${sp(0.9)} 0; }
  .totals .row.strong {
    background: ${STRONG}; color: #fff;
    display: flex; justify-content: space-between; width: 100%; box-sizing: border-box;
    padding: ${sp(2.4)} ${sp(3)};
    margin-top: ${sp(1.6)};
    align-items: baseline;
  }
  .totals .row.strong > .label { color: #fff; font-weight: 700; }
  .totals .row.strong > .value {
    color: #fff; font-weight: 700;
    font-size: calc(${(13 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1));
    font-variant-numeric: tabular-nums;
  }

  /* ── the code in its own bordered box, above the footer ────────────────── */
  .code-box {
    border: 0.5pt solid ${HAIRLINE}; border-radius: ${sp(1.6)};
    padding: ${sp(1.8)}; margin: ${sp(2.6)} 0 0;
    width: fit-content; break-inside: avoid;
  }
  .qr { display: flex; flex-direction: column; align-items: center; gap: ${sp(1.2)}; }
  .qr svg { display: block; }
  .qr .small { font-size: calc(${(7.2 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); color: ${GREY}; }

  /* ── the footer line ───────────────────────────────────────────────────── */
  .footer {
    display: flex; justify-content: space-between; align-items: baseline;
    gap: ${sp(6)}; border-top: 0.5pt solid ${HAIRLINE};
    margin-top: ${sp(3)}; padding-top: ${sp(2)};
    break-inside: avoid;
  }
  .footer p { font-size: calc(${(7.4 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); color: ${GREY}; }
  .footer .row { padding: ${sp(0.4)} 0; font-size: calc(${(7.4 * settings.fontScale * paperScale).toFixed(2)}pt * var(--s, 1)); }
  .footer .row > .label, .footer .row > .value { font-size: inherit; color: ${GREY}; }
</style>
</head>
<body>
${watermark ? `<div class="watermark" aria-hidden="true">${escapeHtml(watermark)}</div>` : ''}
<div class="doc">
${sheet}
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
          : block.emphasis === 'heading'
            ? 'section-heading'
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
    case 'thanks':
      return `<div class="thanks"><p class="thanks-title">${escapeHtml(block.text)}</p></div>`;
    case 'section': {
      // The heading carries its own accent as an inline box, so the underline
      // follows the word to whichever edge the document reads from.
      const heading = `<p class="section-heading"><span>${escapeHtml(block.title)}</span></p>`;
      const lines = (block.lines ?? [])
        .map(
          (line) =>
            `<p class="small" style="text-align:${align === 'right' ? 'right' : 'left'}">${escapeHtml(line)}</p>`,
        )
        .join('');
      const rows = (block.rows ?? [])
        .map(
          (row) =>
            `<div class="row"><span class="label">${escapeHtml(row.label)}</span><span class="value">${escapeHtml(row.value)}</span></div>`,
        )
        .join('');
      return `<div class="section">${heading}${lines}${rows}</div>`;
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
      return renderQrSvg(block.payload, block.caption, document.paper === 'A5' ? 56 : 60);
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
