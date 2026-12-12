/**
 * The print service (Printing.md §3).
 *
 * One entry point for every printable document. It picks a path from what the
 * runtime can actually reach, renders the document for that path, and reports
 * what happened — including which path was used and why a preferred one was not.
 * Nothing here fails silently: every call returns an outcome that says where the
 * document went, and a fallback always carries its reason.
 *
 * The paths, in order of preference:
 *   1. Thermal ESC/POS over WebUSB (or Web Serial), when the runtime exposes it.
 *   2. The browser's own print path, for A4/A5, which is the honest route for
 *      paper: the browser shapes the Arabic and paginates.
 *   3. A PDF download the shop prints from the OS.
 */
import type { PrintDocument, PrintSettings, TransportPreference } from '@packages/domain-printing';
import { detectPrintCapabilities, currentEnvironment, type PrintCapabilities, type RuntimeEnvironment, type ThermalTransportKind } from './capabilities';
import { renderReceiptRaster } from './render/escpos-raster';
import { renderPdf } from './render/pdf';
import { renderHtml } from './render/html';
import { pdfFileName } from './transport/pdf-download';
import { parsePrintFont, type FontWeightKey } from './fonts';
import type { TrueTypeFont } from './text/ttf';
import type { ThermalTransport } from './transport/types';

/** Which path delivered a document. */
export type DeliveryPath = 'thermal' | 'pdf-download' | 'browser-print';

/** What happened to one print job. */
export interface PrintOutcome {
  readonly documentId: string;
  readonly documentKind: PrintDocument['kind'];
  readonly delivered: DeliveryPath;
  /** The thermal transport used, when one was. */
  readonly transport: ThermalTransportKind | null;
  /** Device label reported by the browser, when a device was opened. */
  readonly printerLabel?: string;
  /** File name the PDF was saved as, on the PDF path. */
  readonly fileName?: string;
  /** Why a preferred path was not used. Present whenever `delivered` is a fallback. */
  readonly fallbackReason?: string;
  /** Code points the font could not draw. Non-empty means text was lost. */
  readonly missingCodePoints: readonly number[];
  /** Bytes handed to the device or written to the file. */
  readonly byteLength: number;
}

/** Collaborators the service needs. Injectable so tests describe a runtime. */
export interface PrintServiceDeps {
  /** Loads a font weight as raw bytes. Cached after the first call. */
  readonly loadFontBytes: (weight: FontWeightKey) => Promise<Uint8Array>;
  /** Describes the runtime. Defaults to probing the real one. */
  readonly environment?: RuntimeEnvironment;
  /** Opens a thermal printer, normally by showing the browser's device picker. */
  readonly requestThermal?: (kind: ThermalTransportKind, settings: PrintSettings) => Promise<ThermalTransport | null>;
  /** Saves PDF bytes to the device and returns the file name. */
  readonly savePdf?: (bytes: Uint8Array, fileName: string) => string;
  /** Prints HTML through the platform print path (A4/A5). */
  readonly printHtml?: (html: string) => Promise<void>;
}

/** Options for a single job. */
export interface PrintOptions {
  /** Overrides the branch's transport preference for this job. */
  readonly preference?: TransportPreference;
  /** Skips capability detection, e.g. when the operator already chose a path. */
  readonly capabilities?: PrintCapabilities;
}

/** The print service. One instance per app shell, created at the composition root. */
export class PrintService {
  private readonly fonts = new Map<FontWeightKey, Promise<TrueTypeFont>>();
  private readonly rawFonts = new Map<FontWeightKey, Promise<Uint8Array>>();

  public constructor(private readonly deps: PrintServiceDeps) {}

  /** What this runtime can reach, for the settings screen and for logging. */
  public capabilities(): PrintCapabilities {
    return detectPrintCapabilities(this.deps.environment ?? currentEnvironment());
  }

  /** Loads and caches a font weight. */
  public async font(weight: FontWeightKey = 'regular'): Promise<TrueTypeFont> {
    const cached = this.fonts.get(weight);
    if (cached) return cached;
    const loading = this.deps.loadFontBytes(weight).then((bytes) => parsePrintFont(bytes));
    this.fonts.set(weight, loading);
    return loading;
  }

  /** Raw font bytes, for the HTML renderer's embedded `@font-face`. */
  private async rawFont(weight: FontWeightKey): Promise<Uint8Array> {
    const cached = this.rawFonts.get(weight);
    if (cached) return cached;
    const loading = this.deps.loadFontBytes(weight);
    this.rawFonts.set(weight, loading);
    return loading;
  }

  /** Renders the document as ESC/POS bytes and the bitmap they came from. */
  public async renderThermal(document: PrintDocument, settings: PrintSettings) {
    const [font, boldFont] = await Promise.all([this.font('regular'), this.font('bold')]);
    return renderReceiptRaster(document, { font, boldFont, settings });
  }

  /** Renders the document as PDF bytes. */
  public async renderPdfBytes(document: PrintDocument, settings: PrintSettings): Promise<Uint8Array> {
    const [font, boldFont] = await Promise.all([this.font('regular'), this.font('bold')]);
    return renderPdf(document, { font, boldFont, settings }).bytes;
  }

  /** Renders the document as a self-contained printable HTML page. */
  public async renderHtmlPage(document: PrintDocument, settings: PrintSettings): Promise<string> {
    const [fontBytes, boldFontBytes] = await Promise.all([this.rawFont('regular'), this.rawFont('bold')]);
    return renderHtml(document, { settings, fontBytes, boldFontBytes });
  }

  /**
   * Prints a document, falling back rather than failing.
   *
   * A thermal attempt that throws (unplugged, out of paper, driver error) is
   * reported as a fallback with the error message, not raised: the sale has
   * already completed and blocking the cashier would be worse than a PDF.
   */
  public async print(document: PrintDocument, settings: PrintSettings, options: PrintOptions = {}): Promise<PrintOutcome> {
    const capabilities = options.capabilities ?? this.capabilities();
    const preference = options.preference ?? settings.transport;

    if (preference !== 'pdf') {
      const attempt = await this.tryThermal(document, settings, capabilities, preference);
      if ('outcome' in attempt) return attempt.outcome;
      return this.deliverPdf(document, settings, attempt.skipped);
    }

    return this.deliverPdf(document, settings, 'PDF output was requested for this document type.');
  }

  /**
   * Attempts the thermal path.
   *
   * Returns the outcome when the document went to a printer, or the reason it did
   * not. A reason is always produced, because a job that quietly took the PDF
   * route instead of the printer is exactly the failure an operator cannot see.
   */
  private async tryThermal(
    document: PrintDocument,
    settings: PrintSettings,
    capabilities: PrintCapabilities,
    preference: TransportPreference,
  ): Promise<{ outcome: PrintOutcome } | { skipped: string }> {
    const preferredKind: ThermalTransportKind | null =
      preference === 'webusb' ? 'webusb' : preference === 'web-serial' ? 'web-serial' : capabilities.thermal;
    if (!preferredKind) return { skipped: capabilities.reason };
    if (!this.deps.requestThermal) {
      return { skipped: 'this build has no printer connector configured.' };
    }

    let transport: ThermalTransport | null = null;
    try {
      transport = await this.deps.requestThermal(preferredKind, settings);
      if (!transport) return { skipped: 'no printer was selected.' };
      const rendered = await this.renderThermal(document, settings);
      await transport.send(rendered.bytes);
      return {
        outcome: {
          documentId: document.id,
          documentKind: document.kind,
          delivered: 'thermal',
          transport: transport.kind,
          printerLabel: transport.label,
          missingCodePoints: rendered.missingCodePoints,
          byteLength: rendered.bytes.length,
        },
      };
    } catch (error) {
      return { skipped: `the thermal printer could not be used (${(error as Error).message}).` };
    } finally {
      await transport?.close();
    }
  }

  /** Delivers the document as a PDF the shop prints from the OS. */
  private async deliverPdf(document: PrintDocument, settings: PrintSettings, reason?: string): Promise<PrintOutcome> {
    const bytes = await this.renderPdfBytes(document, settings);
    const fileName = pdfFileName(document);
    if (!this.deps.savePdf) {
      throw new Error('PrintService: no PDF sink is configured, so the document cannot be delivered');
    }
    const savedAs = this.deps.savePdf(bytes, fileName);
    return {
      documentId: document.id,
      documentKind: document.kind,
      delivered: 'pdf-download',
      transport: null,
      fileName: savedAs,
      fallbackReason: reason,
      missingCodePoints: [],
      byteLength: bytes.length,
    };
  }

  /**
   * Prints an A4/A5 document through the platform print path.
   *
   * This is the browser route: the page is handed to the browser, which shapes
   * the Arabic and paginates, and the operator prints it or saves it as PDF.
   * Used for invoices and reports, where the browser is the better renderer and
   * the thermal head is irrelevant.
   */
  public async printThroughBrowser(document: PrintDocument, settings: PrintSettings): Promise<PrintOutcome> {
    if (!this.deps.printHtml) {
      return this.deliverPdf(document, settings, 'this build has no browser print path.');
    }
    const html = await this.renderHtmlPage(document, settings);
    try {
      await this.deps.printHtml(html);
      return {
        documentId: document.id,
        documentKind: document.kind,
        delivered: 'browser-print',
        transport: null,
        missingCodePoints: [],
        byteLength: html.length,
      };
    } catch (error) {
      return this.deliverPdf(document, settings, `the browser print path failed (${(error as Error).message}).`);
    }
  }
}
