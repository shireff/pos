/**
 * EAN-13 and EAN-8, for a code the product already carries.
 *
 * A shop that buys a branded item has a code printed by its supplier, and that
 * code must be printed exactly as it is: changing it, or re-encoding it as a
 * different symbology, produces a label the supplier's own scanner rejects and a
 * number that no longer matches the packaging. So a valid EAN-13 or EAN-8 is
 * drawn as itself, check digit and all, and it is never regenerated.
 *
 * The check digit is not computed here: it is already in the number, and it is
 * verified instead. A 13-digit code with a wrong check digit is refused rather
 * than printed, because it will not scan and the shop would blame the printer.
 */
import { BarcodeEncodingError } from './code128';

/** Left-hand odd-parity patterns, indexed by digit. */
const L_PATTERNS = [
  '0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011',
];

/** Left-hand even-parity patterns, which are the right-hand patterns reversed. */
const G_PATTERNS = L_PATTERNS.map((pattern) => [...pattern].reverse().join(''));

/** Right-hand patterns: the complement of the left-hand odd patterns. */
const R_PATTERNS = L_PATTERNS.map((pattern) => [...pattern].map((bit) => (bit === '1' ? '0' : '1')).join(''));

/** Which of the six left digits use even parity, by first digit. */
const PARITY = [
  'LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
  'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL',
];

/** Verifies the EAN check digit: the weights alternate 3 and 1 from the right. */
export function isValidEanCheckDigit(digits: string): boolean {
  if (!/^\d+$/.test(digits) || digits.length < 8) return false;
  const body = digits.slice(0, -1);
  let sum = 0;
  for (let index = 0; index < body.length; index++) {
    const weight = (body.length - index) % 2 === 1 ? 3 : 1;
    sum += Number(body[index]) * weight;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === Number(digits[digits.length - 1]);
}

/** Encodes a 13-digit EAN as modules. */
export function encodeEan13(value: string): boolean[] {
  if (!/^\d{13}$/.test(value)) {
    throw new BarcodeEncodingError('bad-check-digit', `EAN-13 needs exactly 13 digits, got "${value}".`);
  }
  if (!isValidEanCheckDigit(value)) {
    throw new BarcodeEncodingError('bad-check-digit', `EAN-13 check digit is wrong for "${value}".`);
  }

  const parity = PARITY[Number(value[0])];
  let bits = '101';
  for (let index = 1; index <= 6; index++) {
    const digit = Number(value[index]);
    bits += parity[index - 1] === 'L' ? L_PATTERNS[digit] : G_PATTERNS[digit];
  }
  bits += '01010';
  for (let index = 7; index <= 12; index++) {
    bits += R_PATTERNS[Number(value[index])];
  }
  bits += '101';
  return [...bits].map((bit) => bit === '1');
}

/** Encodes an 8-digit EAN as modules. */
export function encodeEan8(value: string): boolean[] {
  if (!/^\d{8}$/.test(value)) {
    throw new BarcodeEncodingError('bad-check-digit', `EAN-8 needs exactly 8 digits, got "${value}".`);
  }
  if (!isValidEanCheckDigit(value)) {
    throw new BarcodeEncodingError('bad-check-digit', `EAN-8 check digit is wrong for "${value}".`);
  }
  let bits = '101';
  for (let index = 0; index < 4; index++) bits += L_PATTERNS[Number(value[index])];
  bits += '01010';
  for (let index = 4; index < 8; index++) bits += R_PATTERNS[Number(value[index])];
  bits += '101';
  return [...bits].map((bit) => bit === '1');
}
