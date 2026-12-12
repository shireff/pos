/**
 * Choosing a symbology for a label, and encoding it.
 *
 * The rule, and why:
 *
 * - A code the product already carries is printed as itself. A supplier's EAN-13
 *   is drawn as EAN-13, unchanged, because the shop's scanner and the packaging
 *   agree on that number and nothing here is entitled to alter it.
 * - A code the shop invents is drawn as Code 128B. Its check symbol is computed
 *   by this encoder, so nobody at the shop has to calculate anything, and it
 *   encodes the exact characters they typed. The alternative for internal codes,
 *   EAN-13, needs a check digit that is part of the number: a shop that types a
 *   13-digit code by hand gets a symbol that does not scan, with no way to see why.
 */
import { encodeCode128B, BarcodeEncodingError } from './code128';
import { encodeEan13, encodeEan8, isValidEanCheckDigit } from './ean';

export { encodeCode128B, code128CheckSum, BarcodeEncodingError } from './code128';
export { encodeEan13, encodeEan8, isValidEanCheckDigit } from './ean';

/** The symbologies a label can carry. */
export type BarcodeSymbology = 'code128' | 'ean13' | 'ean8';

/** An encoded barcode: one boolean per module, `true` being a bar. */
export interface EncodedBarcode {
  readonly symbology: BarcodeSymbology;
  /** The characters the scanner returns; identical to the value that was encoded. */
  readonly text: string;
  readonly modules: readonly boolean[];
}

/** Picks the symbology for a code without encoding it. */
export function chooseSymbology(value: string): BarcodeSymbology {
  const trimmed = value.trim();
  if (/^\d{13}$/.test(trimmed) && isValidEanCheckDigit(trimmed)) return 'ean13';
  if (/^\d{8}$/.test(trimmed) && isValidEanCheckDigit(trimmed)) return 'ean8';
  return 'code128';
}

/**
 * Encodes a code with the symbology that suits it.
 *
 * A code that cannot be drawn is refused with a reason, never approximated: a
 * label that carries a different number from the one the till looks up is worse
 * than a label that was not printed.
 */
export function encodeBarcode(value: string): EncodedBarcode {
  const text = value.trim();
  const symbology = chooseSymbology(text);
  switch (symbology) {
    case 'ean13':
      return { symbology, text, modules: encodeEan13(text) };
    case 'ean8':
      return { symbology, text, modules: encodeEan8(text) };
    default:
      return { symbology: 'code128', text, modules: encodeCode128B(text) };
  }
}

export type { BarcodeEncodingError as BarcodeError };
