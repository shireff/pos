/**
 * HTML renderer tests (Printing.md §2.4).
 *
 * The browser does the shaping on this path, so what is asserted here is the
 * input the browser is given: the right direction and language, the font
 * embedded so no system font is needed, and the page size the document asks for.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { buildInvoiceDocument, buildReceiptDocument, resolvePrintSettings, type PrintDocument } from '@packages/domain-printing';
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
  it('keeps the totals and the footer in one unbreakable group', () => {
    // A footer printed alone on a second page is the defect this guards: the
    // group forces the browser to move the totals with the footer instead.
    const document = invoice('ar');
    const html = renderHtml(document, {
      settings: resolvePrintSettings('invoice-a4'),
      fontBytes: new Uint8Array([0]),
      boldFontBytes: new Uint8Array([0]),
    });
    expect(html).toContain('<div class="keep">');
    expect(html).toContain('break-inside: avoid');
    // The group opens at the totals block and closes at the end of the document.
    expect(html.indexOf('<div class="keep">')).toBeLessThan(html.indexOf('</div>\n</body>'));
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
    expect(a4).toContain('font-size: 10.50pt');
    expect(a5).toContain('font-size: 9.03pt');
  });
});
