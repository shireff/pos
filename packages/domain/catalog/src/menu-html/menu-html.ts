/**
 * The menu as one self-contained HTML page (docs/Menu_Web.md).
 *
 * It has to open on a machine with no internet, from a USB stick, and look the
 * same: so the stylesheet is inline, the pictures are data URIs the catalogue
 * already holds, the QR is inline SVG, and there is no script at all. The test
 * refuses any external reference, because "looks right on my machine" is exactly
 * what a font or a CDN link gives you until the shop opens it.
 *
 * It is also a printed page, not a web page that happens to have a print
 * stylesheet: A4, a readable type size, a section that never splits across pages,
 * and a price column that lines up down the page.
 */
import { formatPiasters } from '../menu-import/numbers';
import { renderQrSvg } from './qr-svg';
import type { MenuDocument } from './menu-document';

/** Escapes text for HTML. No text from a shop reaches the page unescaped. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Labels the page prints, in the two languages the product prints in. */
const LABELS = {
  ar: {
    scan: 'امسح الكود لعرض القائمة على هاتفك',
    menu: 'قائمة الطعام',
    generated: 'تم التحديث في',
    local: 'يعمل على شبكة المحل بدون إنترنت',
    online: 'يعمل من أي مكان',
  },
  en: {
    scan: 'Scan the code to open the menu on your phone',
    menu: 'Menu',
    generated: 'Updated',
    local: 'Works on the shop network, no internet needed',
    online: 'Works from anywhere',
  },
} as const;

/** Formats the generation date in the shop's own timezone. */
function formatDate(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('day')}/${pick('month')}/${pick('year')}`;
}

/** Renders the menu. */
export function renderMenuHtml(document: MenuDocument): string {
  const labels = LABELS[document.locale];
  const direction = document.locale === 'ar' ? 'rtl' : 'ltr';
  const qr = renderQrSvg(document.link.url, { sizeMm: 34 });
  const shop = document.shop;
  const sections = document.sections.map((section) => {
    const items = section.items.map((item) => {
      const image = item.imageDataUri ? `<img class="item-image" src="${escapeHtml(item.imageDataUri)}" alt="">` : "";
      const description = item.description ? `<p class="item-description">${escapeHtml(item.description)}</p>` : "";
      const sku = item.sku ? `<span class="item-sku">${escapeHtml(item.sku)}</span>` : "";
      const line = `<div class="item-line"><span class="item-name">${escapeHtml(item.name)}</span><span class="item-price">${escapeHtml(formatPiasters(item.pricePiasters))}</span></div>`;
      return `<li class="item">${image}<div class="item-text">${line}${description}${sku}</div></li>`;
    }).join("\n");
    const note = section.note ? `<p class="section-note">${escapeHtml(section.note)}</p>` : "";
    return `<section class="section"><h2>${escapeHtml(section.name)}</h2>${note}<ul class="items">${items}</ul></section>`;
  }).join("\n");
  const identity = [shop.branchName, shop.address].filter(Boolean).map((line) => escapeHtml(String(line)));
  const phone = shop.phone ? `<p class="shop-line">${escapeHtml(shop.phone)}</p>` : "";
  const footerNote = document.footerNote ? `<p class="shop-line">${escapeHtml(document.footerNote)}</p>` : "";
  const modeNote = document.link.mode === "local" ? labels.local : labels.online;
  const date = escapeHtml(formatDate(document.generatedAt, document.timeZone));
  const scanUrl = escapeHtml(document.link.url);

/**
 * The stylesheet, inline.
 *
 * Written here rather than in a file the page links to, because the page has to
 * open with no network. Print rules are part of it, not an afterthought: the menu
 * is printed far more often than it is browsed.
 */
const MENU_STYLES = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #111; }
  body { font-family: "Segoe UI", "Noto Naskh Arabic", "Amiri", system-ui, sans-serif;
    font-size: 12pt; line-height: 1.5; padding: 14mm; max-width: 210mm; margin: 0 auto; }
  header { display: flex; gap: 8mm; align-items: flex-start; justify-content: space-between;
    border-bottom: 1.5pt solid #111; padding-bottom: 4mm; }
  .shop { display: flex; flex-direction: column; gap: 1mm; }
  .shop-name { font-size: 22pt; font-weight: 700; margin: 0; }
  .shop-line { margin: 0; font-size: 10.5pt; color: #333; }
  .scan { display: flex; flex-direction: column; align-items: center; gap: 1.5mm; text-align: center; }
  .scan svg { display: block; }
  .scan-caption { font-size: 8.5pt; margin: 0; max-width: 40mm; }
  .scan-url { font-size: 8pt; color: #333; direction: ltr; word-break: break-all; margin: 0; }
  .section { margin-top: 7mm; break-inside: avoid; page-break-inside: avoid; }
  .section h2 { font-size: 15pt; margin: 0 0 2mm; border-bottom: 0.6pt solid #999; padding-bottom: 1mm; }
  .section-note { margin: 0 0 2mm; font-size: 9.5pt; color: #444; }
  .items { list-style: none; margin: 0; padding: 0; }
  .item { display: flex; gap: 4mm; align-items: flex-start; padding: 2mm 0;
    border-bottom: 0.4pt dotted #ccc; break-inside: avoid; page-break-inside: avoid; }
  .item:last-child { border-bottom: 0; }
  .item-image { width: 22mm; height: 22mm; object-fit: cover; border-radius: 1.5mm; flex: none; }
  .item-text { flex: 1 1 auto; min-width: 0; }
  .item-line { display: flex; justify-content: space-between; gap: 4mm; align-items: baseline; }
  .item-name { font-weight: 600; }
  .item-price { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .item-description { margin: 0.5mm 0 0; font-size: 9.5pt; color: #444; }
  .item-sku { font-size: 8pt; color: #666; }
  footer { margin-top: 8mm; border-top: 0.6pt solid #999; padding-top: 3mm;
    font-size: 9pt; color: #444; display: flex; justify-content: space-between; gap: 4mm; }
  @page { size: A4; margin: 12mm; }
  @media print {
    body { padding: 0; max-width: none; }
    .scan svg { width: 30mm; height: 30mm; }
  }
`;
  return `<!DOCTYPE html>
<html dir="${direction}" lang="${document.locale}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(shop.companyName)} - ${labels.menu}</title>
<style>${MENU_STYLES}</style>
</head>
<body>
<header>
  <div class="shop">
    <h1 class="shop-name">${escapeHtml(shop.companyName)}</h1>
    ${identity.map((line) => `<p class="shop-line">${line}</p>`).join("")}
    ${phone}
  </div>
  <div class="scan">
    ${qr.svg}
    <p class="scan-caption">${labels.scan}</p>
    <p class="scan-url">${scanUrl}</p>
  </div>
</header>
${sections}
<footer><span>${labels.generated} ${date}</span><span>${modeNote}</span></footer>
${footerNote}
</body>
</html>`;
}
