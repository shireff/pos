/**
 * Code 128, subset B.
 *
 * Chosen for internally generated codes for one reason that matters in a shop:
 * the check symbol is computed by the encoder, never typed by the person, so a
 * code the shop invents ("TEA-250", "12-34") needs no arithmetic from anyone and
 * still scans reliably. It is also the densest common 1D symbology, which keeps
 * a label small enough to read on a 40mm sticker.
 *
 * Subset B covers printable ASCII 32..126, which is what an item code or an SKU
 * is made of. A code containing anything else is refused rather than silently
 * transliterated: a label that prints a different string from the one the till
 * will look up is worse than no label.
 *
 * The check symbol is a weighted modulo-103 sum and is part of the symbol, not of
 * the data: a scanner returns the characters the shop typed.
 */
import { CODE128_PATTERNS } from './code128-table';

/** Start character for subset B. */
const START_B = 104;
/** Stop pattern, which is 13 modules rather than 11. */
const STOP = 106;

/** Raised when a value cannot be drawn as Code 128. */
export class BarcodeEncodingError extends Error {
  public readonly code: 'unsupported-characters' | 'too-long' | 'empty' | 'bad-check-digit';

  public constructor(code: BarcodeEncodingError['code'], message: string) {
    super(message);
    this.name = 'BarcodeEncodingError';
    this.code = code;
  }
}

/** Expands a six-element pattern into one bit per module. */
function expand(pattern: string): boolean[] {
  const modules: boolean[] = [];
  for (let index = 0; index < pattern.length; index++) {
    const symbol = pattern[index];
    const width = symbol.toLowerCase().charCodeAt(0) - 96;
    const isBar = symbol === symbol.toUpperCase();
    for (let dot = 0; dot < width; dot++) modules.push(isBar);
  }
  return modules;
}

/** The weighted modulo-103 check symbol. */
export function code128CheckSum(values: readonly number[]): number {
  // The start character has weight 1, the first data character weight 1, the
  // second weight 2, and so on.
  let sum = values[0];
  for (let index = 1; index < values.length; index++) sum += values[index] * index;
  return sum % 103;
}

/**
 * Encodes text as Code 128B and returns one boolean per module.
 *
 * `true` is a bar. The array starts with a bar and ends with the stop pattern's
 * final bar, so a renderer only has to decide how wide a module is.
 */
export function encodeCode128B(value: string): boolean[] {
  if (value.length === 0) throw new BarcodeEncodingError('empty', 'A barcode cannot be empty.');
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || code > 126) {
      throw new BarcodeEncodingError(
        'unsupported-characters',
        `Code 128B cannot encode "${character}" (code point ${code}); only printable ASCII is allowed.`,
      );
    }
  }
  if (value.length > 40) {
    throw new BarcodeEncodingError('too-long', 'A Code 128 code of more than 40 characters will not fit a label.');
  }

  const values = [START_B, ...[...value].map((character) => (character.codePointAt(0) ?? 32) - 32)];
  const check = code128CheckSum(values);

  const modules: boolean[] = [];
  for (const value of [...values, check]) {
    modules.push(...expand(CODE128_PATTERNS[value]));
  }
  modules.push(...expand(CODE128_PATTERNS[STOP]));
  // The stop pattern is followed by the two-module termination bar.
  modules.push(true, true);
  return modules;
}
