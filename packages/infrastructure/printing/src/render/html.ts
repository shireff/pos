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
import { buildFlow, totalCellText, type FlowBlock } from './flow';

export interface HtmlRenderOptions {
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
const A5_TYPE_SCALE = 0.86;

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
  });

  const paperScale = document.paper === 'A5' ? A5_TYPE_SCALE : 1;

  const rows: string[] = [];
  // The totals and the footer are kept together. Without this the browser is
  // free to break between them and print a page holding nothing but the closing
  // line, which is the page a tax inspector sees.
  const keepFrom = blocks.reduce((last, block, index) => (block.kind === 'totals' ? index : last), -1);
  for (let index = 0; index < blocks.length; index++) {
    if (index === keepFrom) rows.push('<div class="keep">');
    rows.push(renderBlock(blocks[index], document, align, family));
  }
  if (keepFrom >= 0) rows.push('</div>');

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
    margin: ${settings.marginMm}mm;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    color: #000;
    font-family: '${family}';
    font-size: ${(10.5 * settings.fontScale * paperScale).toFixed(2)}pt;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }
  body { padding: ${settings.marginMm}mm; }
  @media print { body { padding: 0; } }
  .doc { direction: ${direction}; text-align: ${align}; }
  .center { text-align: center; }
  .title { font-size: ${(18 * settings.fontScale * paperScale).toFixed(2)}pt; font-weight: 700; margin: 0; }
  .branch { font-size: ${(11.5 * settings.fontScale * paperScale).toFixed(2)}pt; margin: 0; }
  .small { font-size: ${(8.5 * settings.fontScale * paperScale).toFixed(2)}pt; margin: 0; }
  .doc-title { font-size: ${(11.5 * settings.fontScale * paperScale).toFixed(2)}pt; font-weight: 700; margin: 0; }
  /* Totals and footer travel together; a footer alone on a page is a defect. */
  .keep { break-inside: avoid; page-break-inside: avoid; }
  .row { display: flex; justify-content: space-between; gap: 8mm; }
  .row > .label { font-weight: inherit; }
  .row > .value { font-variant-numeric: tabular-nums; }
  .rule { border: 0; border-top: 0.4pt solid #444; margin: 2mm 0; }
  .spacer { height: ${(4 * settings.fontScale).toFixed(1)}mm; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 0.8mm 1.5mm; vertical-align: top; }
  th { font-weight: 700; border-bottom: 0.4pt solid #444; }
  th.identity { text-align: ${direction === 'rtl' ? 'right' : 'left'}; font-size: ${(8.5 * settings.fontScale * paperScale).toFixed(2)}pt; font-weight: 400; color: #333; padding-bottom: 1.5mm; }
  td.num, th.num { text-align: ${direction === 'rtl' ? 'left' : 'right'}; font-variant-numeric: tabular-nums; }
  tr { break-inside: avoid; }
  .strong { font-weight: 700; }
</style>
</head>
<body>
<div class="doc">
${rows.join('\n')}
</div>
</body>
</html>`;
}

/** Renders one flow block to HTML. */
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
      const style =
        block.align === 'center'
          ? ''
          : ` style="text-align:${block.align === 'end' ? (align === 'right' ? 'right' : 'left') : align === 'right' ? 'left' : 'right'}"`;
      return `<p class="${classes}"${style}>${escapeHtml(block.text)}</p>`;
    }
    case 'row':
      return `<div class="row${block.strong ? ' strong' : ''}"><span class="label">${escapeHtml(block.label)}</span><span class="value">${escapeHtml(block.value)}</span></div>`;
    case 'rule':
      return '<hr class="rule">';
    case 'spacer':
      return '<div class="spacer"></div>';
    case 'totals':
      return block.rows
        .map(
          (total) =>
            `<div class="row${total.kind === 'grand-total' ? ' strong' : ''}"><span class="label">${escapeHtml(total.label)}</span><span class="value">${escapeHtml(totalCellText(total, document))}</span></div>`,
        )
        .join('\n');
    case 'table': {
      // The document identity rides in the table head because a head repeats on
      // every printed page. A second page that shows only column headings leaves
      // the reader unable to tell which invoice it belongs to.
      const identity = [
        escapeHtml(document.company.companyName),
        escapeHtml(document.title),
        document.reference ? escapeHtml(document.reference) : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const header = block.showHeader
        ? `<thead><tr><th class="identity" colspan="${block.columns.length}">${identity}</th></tr>` +
          `<tr>${block.columns
            .map((column) => `<th class="${column.align === 'end' ? 'num' : ''}">${escapeHtml(column.label)}</th>`)
            .join('')}</tr></thead>`
        : '';
      const body = block.rows
        .map(
          (row) =>
            `<tr>${block.columns
              .map((column) => `<td class="${column.align === 'end' ? 'num' : ''}">${escapeHtml(row[column.key] ?? '')}</td>`)
              .join('')}</tr>`,
        )
        .join('');
      return `<table>${header}<tbody>${body}</tbody></table>`;
    }
  }
}
