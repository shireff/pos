/**
 * The PDF-download fallback (Printing.md §3.3).
 *
 * When no thermal printer is reachable, the sale still has to produce a
 * document the shop can hand over or print later from the OS. This saves the
 * rendered PDF to the device as a file: no print dialog to click, no network,
 * and the same bytes whether the operator prints it now or tomorrow.
 *
 * The filename is derived from the document so a reprint is recognisable and two
 * documents never overwrite each other silently.
 */
import type { PrintDocument } from '@packages/domain-printing';

/** Filesystem-safe file name for a document, e.g. `receipt-ORD-2026-0042.pdf`. */
export function pdfFileName(document: PrintDocument): string {
  const reference = (document.reference ?? document.id).replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-+/g, '-');
  const kind = document.kind === 'receipt-80mm' ? 'receipt' : document.kind.replace('-', '');
  return `${kind}-${reference}.pdf`;
}

/** Raised when a browser cannot save the file. */
export class PdfDownloadError extends Error {
  public constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PdfDownloadError';
  }
}

/**
 * Saves PDF bytes to the device through the browser's download mechanism.
 *
 * Returns the file name used, so the caller can tell the operator where the file
 * went instead of leaving them to guess.
 */
export function downloadPdf(bytes: Uint8Array, fileName: string): string {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new PdfDownloadError('saving a PDF needs a browser document');
  }
  let url: string;
  try {
    // Copy into a fresh buffer: a Blob view over a subarray would save the wrong
    // slice on some engines.
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    url = URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));
  } catch (cause) {
    throw new PdfDownloadError('the PDF could not be prepared for saving', { cause });
  }

  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return fileName;
  } catch (cause) {
    throw new PdfDownloadError('the PDF could not be saved', { cause });
  } finally {
    // Give the download a moment to start before releasing the object URL.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}
