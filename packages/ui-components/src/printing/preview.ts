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

/** The shop identity the preview prints. Neutral on purpose: no real tenant. */
const SAMPLE_COMPANY = {
  companyName: 'متجر الشرق',
  branchName: 'فرع المعادي',
  branchAddress: '١٢ شارع ٩، المعادي',
  phone: '01012345678',
  taxRegistrationNumber: '123-456-789',
} as const;

/** One small sale: enough lines to show the table, the totals and the footer. */
const SAMPLE_SALE = {
  orderId: 'ORD-2026-0042',
  lines: [
    { name: 'حليب طازج ١ لتر', qty: 2, unitPricePiasters: 1500, lineTotalPiasters: 3000 },
    { name: 'خبز بلدي', qty: 1, unitPricePiasters: 500, lineTotalPiasters: 500 },
    { name: 'جبن أبيض', qty: 1, unitPricePiasters: 4250, lineTotalPiasters: 4250 },
  ],
  subtotalPiasters: 7750,
  discountPiasters: 250,
  taxPiasters: 1050,
  grandTotalPiasters: 8550,
  cashierId: 'أحمد',
  createdAt: '2026-12-12T10:30:00+02:00',
};

const SAMPLE_CURRENCY_CODE = 'EGP';

export interface InvoicePreviewOptions {
  /** The identity to print; defaults to the neutral sample shop. */
  readonly company?: DocumentContext['company'];
  readonly locale?: DocumentContext['locale'];
  readonly numerals?: DocumentContext['numerals'];
  readonly currencyCode?: string;
  readonly timeZone?: string;
  /** Paper of the document being previewed. */
  readonly paper?: 'A4' | 'A5';
}

/** Builds the preview HTML for one layout. */
export function renderInvoicePreview(
  template: TenantPrintTemplate,
  options: InvoicePreviewOptions = {},
  fontBytes: Uint8Array = new Uint8Array(0),
): string {
  const context: DocumentContext = {
    company: options.company ?? SAMPLE_COMPANY,
    locale: options.locale ?? 'ar',
    numerals: options.numerals ?? 'arabic-indic',
    currencyCode: options.currencyCode ?? SAMPLE_CURRENCY_CODE,
    timeZone: options.timeZone ?? 'Africa/Cairo',
    template,
  };
  const document = buildInvoiceDocument(SAMPLE_SALE, context, options.paper ?? 'A4');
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
  options: InvoicePreviewOptions = {},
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
