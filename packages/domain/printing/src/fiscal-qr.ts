/**
 * The fiscal code a document carries, and where its payload comes from
 * (Printing.md §7).
 *
 * Printing does not build the payload. Which tags a code carries depends on what
 * the document is, a standard invoice stopping at tag 8 and a simplified one at
 * tag 9, and a code carrying only the five local tags is not a compliant code for
 * any of the printed kinds. That is the fiscal lane's business: it signs the
 * invoice and encodes the payload, and the fiscal use case hands the finished
 * string to printing the same way it hands over the totals and the tax number.
 *
 * So this takes a payload string and, optionally, a caption. The caption defaults
 * to the plain one from the dictionary. A caption that claims verification, names
 * the tax authority, or otherwise says more than "this is a QR code" would be the
 * printer writing a regulatory claim the fiscal lane never made, and an inspector
 * reads the caption before scanning the code.
 */
import type { PrintDocument } from './document';
import { labelsFor } from './builders';

/**
 * Attaches a fiscal code to a document, or returns the document untouched when
 * there is no payload to print.
 *
 * A tenant without the feature, an invoice that is not stamped yet, or a caller
 * that simply has no code all arrive here the same way: no payload, no code. The
 * printer prints nothing rather than an empty box or a code it made up.
 */
export function withFiscalQr(document: PrintDocument, payload?: string, caption?: string): PrintDocument {
  const code = payload?.trim();
  if (!code) return document;
  return {
    ...document,
    fiscalQr: { payload: code, caption: caption ?? labelsFor(document.locale).qrCaption },
  };
}
