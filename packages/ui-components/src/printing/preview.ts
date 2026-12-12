/**
 * The preview an owner sees beside the editor (Printing.md §1.5).
 *
 * The preview is not a picture of an invoice: it is the invoice. The same
 * builders and the same HTML renderer that produce the paper path are handed a
 * sample sale and the layout being edited, so what the owner approves is what the
 * shop prints, at the same sizes and in the same order.
 *
 * The Arabic font is embedded when the browser can load it and skipped when it
 * cannot: a preview drawn in a fallback face still shows every label, size and
 * order change, and a preview that refuses to render because a font file is
 * missing would be worse than one drawn in a substitute.
 */
import {
  buildInvoiceDocument,
  type DocumentContext,
  type TenantPrintTemplate,
} from '@packages/domain-printing';
import { loadFontBytes, renderHtml } from '@packages/infrastructure-printing';
import { translate } from '../i18n';
import { currencyLabel, numeralsForLocale } from '../money';

/**
 * The dictionary keys the sample page prints, exported for the same reason the
 * editor's are: a missing key must fail a test, not the preview.
 */
export const PRINT_PREVIEW_KEYS = [
  'shop',
  'branch',
  'address',
  'cashier',
  'line.milk',
  'line.bread',
  'line.cheese',
] as const;

/**
 * The sample the preview prints.
 *
 * Its words are dictionary entries rather than literals: the preview is a page,
 * and every word on a page follows the language the page prints in. The identity
 * is neutral on purpose: no real tenant, and no market assumed.
 */
function sampleCompany(locale: 'ar' | 'en'): DocumentContext['company'] {
  return {
    companyName: translate(locale, 'printing.preview.shop'),
    branchName: translate(locale, 'printing.preview.branch'),
    branchAddress: translate(locale, 'printing.preview.address'),
    phone: '01012345678',
    // Plain digits, as a real registration number is: a dashed placeholder in an
    // Arabic paragraph reorders under bidi and reads as a different number.
    taxRegistrationNumber: '123456789',
  };
}

/** One small sale: enough lines to show the table, the totals and the footer. */
function sampleSale(locale: 'ar' | 'en') {
  return {
    orderId: 'ORD-2026-0042',
    lines: [
      {
        name: translate(locale, 'printing.preview.line.milk'),
        qty: 2,
        unitPricePiasters: 1500,
        lineTotalPiasters: 3000,
      },
      {
        name: translate(locale, 'printing.preview.line.bread'),
        qty: 1,
        unitPricePiasters: 500,
        lineTotalPiasters: 500,
      },
      {
        name: translate(locale, 'printing.preview.line.cheese'),
        qty: 1,
        unitPricePiasters: 4250,
        lineTotalPiasters: 4250,
      },
    ],
    subtotalPiasters: 7750,
    discountPiasters: 250,
    taxPiasters: 1050,
    grandTotalPiasters: 8550,
    cashierId: translate(locale, 'printing.preview.cashier'),
    createdAt: '2026-12-12T10:30:00+02:00',
  };
}

export interface InvoicePreviewOptions {
  /** The identity to print; defaults to the neutral sample shop. */
  readonly company?: DocumentContext['company'];
  /**
   * The language the previewed invoice prints in: the company's, not the
   * screen's. Required, because a page drawn in a language nobody chose is a
   * page the owner cannot judge.
   */
  readonly locale: DocumentContext['locale'];
  readonly numerals?: DocumentContext['numerals'];
  /**
   * The company's currency. Required and with no default: the product runs in
   * more than one market, so a symbol guessed here is wrong somewhere.
   */
  readonly currencyCode: string;
  readonly timeZone?: string;
  /** Paper of the document being previewed. */
  readonly paper?: 'A4' | 'A5';
}

/** Builds the preview HTML for one layout. */
export function renderInvoicePreview(
  template: TenantPrintTemplate,
  options: InvoicePreviewOptions,
  fontBytes: Uint8Array = new Uint8Array(0),
): string {
  const context: DocumentContext = {
    company: options.company ?? sampleCompany(options.locale),
    locale: options.locale,
    // The numerals follow the language the page prints in, as they do on paper.
    numerals: options.numerals ?? numeralsForLocale(options.locale),
    // The label comes from the money module, which owns it for screen and paper.
    currencyCode: currencyLabel(options.currencyCode, options.locale),
    timeZone: options.timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone,
    template,
  };
  const document = buildInvoiceDocument(sampleSale(options.locale), context, options.paper ?? 'A4');
  return renderHtml(document, {
    settings: {
      thermalWidthDots: 576,
      thermalDpi: 203,
      numerals: context.numerals,
      locale: context.locale,
      copies: 1,
      marginMm: 12,
      headerLines: [],
      footerLines: [],
      showTaxRegistration: true,
      showSku: false,
      transport: 'pdf',
      rasterBandHeight: 64,
      fontScale: 1,
      serialBaudRate: 9600,
    },
    fontBytes,
    boldFontBytes: fontBytes,
  });
}

/**
 * A preview renderer that upgrades itself to the real font when it loads.
 *
 * Returned synchronously so a screen can render on the first paint; the caller
 * re-renders once the font arrives, which is a second and not a spinner.
 */
export function createInvoicePreviewRenderer(
  options: InvoicePreviewOptions,
): { render: (template: TenantPrintTemplate) => string; ready: Promise<void> } {
  let fontBytes: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
  // The caller awaits `ready` and re-renders; the bytes are then already here, so
  // the second render draws the real face instead of a substitute.
  const ready = loadFontBytes('regular')
    .then((bytes) => {
      fontBytes = bytes;
    })
    .catch(() => undefined);

  return {
    render: (template: TenantPrintTemplate) => renderInvoicePreview(template, options, fontBytes),
    ready: ready.then(() => undefined),
  };
}
