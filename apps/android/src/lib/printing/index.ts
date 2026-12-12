/**
 * Composition root for the print service on the Mobile (Capacitor) shell
 * (Architecture.md §8, Printing.md §3).
 *
 * One service instance for the whole app: the fonts are parsed once, the
 * capability probe runs once per call, and every screen prints through the same
 * object. A screen chooses *which document* to print, never *how* — swapping a
 * transport or a renderer happens here and nowhere else.
 */
import {
  PrintService,
  downloadPdf,
  loadFontBytes,
  printHtmlViaIframe,
  requestWebSerialPrinter,
  requestWebUsbPrinter,
} from '@packages/infrastructure-printing';
import type { BranchPrintSettings, DocumentKind, PrintSettings } from '@packages/domain-printing';
import { resolvePrintSettings } from '@packages/domain-printing';

export const printService = new PrintService({
  loadFontBytes: (weight) => loadFontBytes(weight),
  requestThermal: async (kind, settings) => {
    // WebUSB reaches a USB printer-class device directly; Web Serial reaches a
    // serial/CDC printer at the branch's configured line rate.
    return kind === 'webusb' ? requestWebUsbPrinter() : requestWebSerialPrinter(settings.serialBaudRate);
  },
  savePdf: (bytes, fileName) => downloadPdf(bytes, fileName),
  printHtml: (html) => printHtmlViaIframe(html),
});

/** Settings a document type prints with, given the branch's stored overrides. */
export function settingsFor(branch: BranchPrintSettings | null, kind: DocumentKind): PrintSettings {
  return resolvePrintSettings(kind, branch ?? undefined);
}

export type { PrintOutcome } from '@packages/infrastructure-printing';
