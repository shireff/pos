/**
 * HTML renderer tests (Printing.md §2.4).
 *
 * The browser does the shaping on this path, so what is asserted here is the
 * input the browser is given: the right direction and language, the font
 * embedded so no system font is needed, and the page size the document asks for.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import {
  buildInvoiceDocument,
  buildReceiptDocument,
  buildReturnReceiptDocument,
  labelsFor,
  resolvePrintSettings,
  type PrintDocument,
} from '@packages/domain-printing';
import { loadFontBytesNode } from '../fonts/load-node';
import { renderHtml, toBase64 } from './html';

const company = { companyName: 'متجر الشرق', branchName: 'فرع القاهرة', taxRegistrationNumber: '123-456-789' };

function invoice(locale: 'ar' | 'en'): PrintDocument {
  return buildInvoiceDocument(
    {
      orderId: 'ORD-1',
      lines: [{ name: locale === 'ar' ? 'حليب طازج' : 'Fresh milk', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 }],
      subtotalPiasters: 3000,
      grandTotalPiasters: 3000,
      createdAt: '2026-12-12T10:30:00+02:00',
    },
    { company, locale, numerals: locale === 'ar' ? 'arabic-indic' : 'latin', currencyCode: 'EGP', timeZone: 'Africa/Cairo' },
  );
}

describe('renderHtml', () => {
  let fontBytes: Uint8Array;
  let boldFontBytes: Uint8Array;

  beforeAll(async () => {
    fontBytes = await loadFontBytesNode('regular');
    boldFontBytes = await loadFontBytesNode('bold');
  });

  const settings = resolvePrintSettings('invoice-a4');

  it('declares right-to-left and Arabic for an Arabic document', () => {
    const html = renderHtml(invoice('ar'), { settings, fontBytes, boldFontBytes });
    expect(html).toContain('<html dir="rtl" lang="ar">');
    expect(html).toContain('direction: rtl');
  });

  it('declares left-to-right for an English document', () => {
    const html = renderHtml(invoice('en'), { settings, fontBytes, boldFontBytes });
    expect(html).toContain('<html dir="ltr" lang="en">');
  });

  it('embeds the font so the machine needs no Arabic font installed', () => {
    const html = renderHtml(invoice('ar'), { settings, fontBytes, boldFontBytes });
    expect(html).toContain("src: url('data:font/ttf;base64,");
    // Two weights, both inline; nothing is fetched over the network.
    expect((html.match(/data:font\/ttf;base64,/g) ?? []).length).toBe(2);
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
  });

  it('prints a return on the invoice sheet under its own name, not as an invoice', () => {
    const document = buildReturnReceiptDocument(
      {
        returnId: 'RET-1',
        originalOrderId: 'ORD-1',
        status: 'approved',
        lines: [{ name: 'خبز بلدي', qty: 2, refundAmountPiasters: 1000 }],
        refundAmountPiasters: 1000,
        refundMethodLabel: 'نقدي',
        reason: 'عيب في المنتج',
        approvedAt: '2026-12-12T11:00:00+02:00',
      },
      { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'EGP', timeZone: 'Africa/Cairo' },
      'A4',
    );
    const html = renderHtml(document, { settings, fontBytes, boldFontBytes });
    const chip = /<span class="chip">([^<]*)<\/span>/.exec(html)?.[1];
    expect(chip).toBe(labelsFor('ar').returnTitle);
    expect(chip).not.toBe(labelsFor('ar').invoiceTitle);
  });

  it('sets the page size from the document kind', () => {
    const a4 = renderHtml(invoice('ar'), { settings, fontBytes, boldFontBytes });
    expect(a4).toContain('size: A4;');
    const a5 = buildInvoiceDocument(
      {
        orderId: 'ORD-1',
        lines: [],
        subtotalPiasters: 0,
        grandTotalPiasters: 0,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'EGP', timeZone: 'Africa/Cairo' },
      'A5',
    );
    expect(renderHtml(a5, { settings, fontBytes, boldFontBytes })).toContain('size: A5;');
  });

  it('keeps text in logical order and escapes markup', () => {
    const receipt = buildReceiptDocument(
      {
        orderId: 'ORD-<script>',
        lines: [{ name: 'حليب & خبز', qty: 1, unitPricePiasters: 100, lineTotalPiasters: 100 }],
        subtotalPiasters: 100,
        grandTotalPiasters: 100,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'EGP', timeZone: 'Africa/Cairo' },
    );
    const html = renderHtml(receipt, { settings, fontBytes, boldFontBytes });
    // Logical order: the item name appears as typed, not reversed.
    expect(html).toContain('حليب &amp; خبز');
    expect(html).not.toContain('<script>');
  });

  it('renders items as a table on paper and not as stacked lines', () => {
    const html = renderHtml(invoice('ar'), { settings, fontBytes, boldFontBytes });
    expect(html).toContain('<table>');
    expect(html).toContain('<th');
  });
});

describe('toBase64', () => {
  it('encodes without Buffer or btoa', () => {
    expect(toBase64(new Uint8Array([0x00, 0x01, 0x02]))).toBe('AAEC');
    expect(toBase64(new Uint8Array([0x66]))).toBe('Zg==');
    expect(toBase64(new Uint8Array([0x66, 0x6f]))).toBe('Zm8=');
    expect(toBase64(new Uint8Array([]))).toBe('');
  });
});

describe('renderHtml page breaking', () => {
  it('keeps the totals together and prints the footer on every page', () => {
    // A totals block split across a page break is the defect this guards, and a
    // footer that appears only once leaves later pages unidentified. The totals
    // carry break-inside: avoid; the footer is a fixed band, which Chromium
    // repeats on every printed page.
    const document = invoice('ar');
    const html = renderHtml(document, {
      settings: resolvePrintSettings('invoice-a4'),
      fontBytes: new Uint8Array([0]),
      boldFontBytes: new Uint8Array([0]),
    });
    expect(html).toContain('.totals {');
    expect(html).toContain('break-inside: avoid');
    expect(html).toContain('<div class="totals">');
    // The footer is the last band of the sheet, not a pinned band: the end matter
    // is anchored with an auto margin (Printing.md §9.4).
    expect(html).toContain('margin-top: auto');
    // The totals block is opened before the footer and closed before it ends.
    expect(html.indexOf('<div class="totals">')).toBeLessThan(html.indexOf('<footer class="footer">'));
  });

  it('scales type down for A5 so a normal invoice fits on one page', () => {
    const settings = resolvePrintSettings('invoice-a5');
    const a4 = renderHtml(invoice('ar'), { settings, fontBytes: new Uint8Array([0]), boldFontBytes: new Uint8Array([0]) });
    const a5Document = buildInvoiceDocument(
      {
        orderId: 'ORD-1',
        lines: [{ name: 'حليب', qty: 1, unitPricePiasters: 100, lineTotalPiasters: 100 }],
        subtotalPiasters: 100,
        grandTotalPiasters: 100,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'EGP', timeZone: 'Africa/Cairo' },
      'A5',
    );
    const a5 = renderHtml(a5Document, { settings, fontBytes: new Uint8Array([0]), boldFontBytes: new Uint8Array([0]) });
    // The size is expressed as a calc so a tenant's layout can multiply it
    // (`--s`), which is how "make the total bigger" reaches this path too.
    expect(a4).toContain('font-size: calc(9.80pt * var(--s, 1))');
    expect(a5).toContain('font-size: calc(7.64pt * var(--s, 1))');
    // The rhythm scales with the paper too. Type alone shrinking left A5 with
    // A4's margins and padding, which is what pushed a short invoice onto a
    // second page even after the type scale was reduced.
    expect(a4).toContain('margin: 3.00mm 0');
    expect(a5).toContain('margin: 2.34mm 0');
  });
});

describe('renderHtml long documents', () => {
  const manyLines = (count: number): PrintDocument =>
    buildInvoiceDocument(
      {
        orderId: 'ORD-LONG',
        lines: Array.from({ length: count }, (_, index) => ({
          name: `صنف رقم ${index + 1}`,
          qty: 1,
          unitPricePiasters: 1000 + index,
          lineTotalPiasters: 1000 + index,
        })),
        subtotalPiasters: 100000,
        grandTotalPiasters: 100000,
        createdAt: '2026-12-12T10:30:00+02:00',
      },
      { company, locale: 'ar', numerals: 'arabic-indic', currencyCode: 'EGP', timeZone: 'Africa/Cairo' },
      'A5',
    );

  const options = {
    settings: resolvePrintSettings('invoice-a5'),
    fontBytes: new Uint8Array([0]),
    boldFontBytes: new Uint8Array([0]),
  };

  it('repeats the document identity in the table head so a second page is identifiable', () => {
    // The table head repeats on every printed page; a continuation page that
    // showed only column headings would not say which invoice it belonged to.
    const html = renderHtml(manyLines(30), options);
    const head = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
    expect(head).toContain('class="identity"');
    // The identity line is the reference and the document title: the shop name is
    // already in the letterhead, and the reference is what a continuation page
    // needs to be matched to its invoice.
    expect(head).toContain('ORD-LONG');
    // The title in the head is the document's own title, which is the neutral one
    // for a tenant that is not linked to a tax authority (Printing.md §8.4).
    expect(head).toContain('فاتورة');
  });

  it('prints every line of a long invoice rather than dropping the overflow', () => {
    const html = renderHtml(manyLines(30), options);
    const body = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
    const rowCount = (body.match(/<tr>/g) ?? []).length;
    expect(rowCount).toBe(30);
  });

  it('keeps the column headings in the same head as the identity row', () => {
    const html = renderHtml(manyLines(30), options);
    const head = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
    expect(head).toContain('الصنف');
    expect(head.indexOf('identity')).toBeLessThan(head.indexOf('الصنف'));
  });
});
