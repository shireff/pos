/**
 * Reading the numbers a shop types into a spreadsheet.
 *
 * Money never goes through a float on its way in. `Number('18.50')` is fine, but
 * `Number('0.1') + Number('0.2')` is not, and a line total built by multiplying
 * two parsed floats can be a piaster off the number the shop checked on paper.
 * So money is parsed digit by digit into piasters: the whole part times a hundred
 * plus the fraction, with the fraction rejected rather than rounded when it is
 * longer than the currency has room for.
 *
 * Arabic-Indic digits are accepted, because a shop with an Arabic keyboard types
 * ١٨٫٥٠ and means eighteen and a half.
 */

const ARABIC_INDIC_ZERO = 0x0660;
const EXTENDED_ARABIC_INDIC_ZERO = 0x06f0;

/** Rewrites Arabic-Indic digits to ASCII and the Arabic decimal separator to a dot. */
export function normalizeDigits(input: string): string {
  let out = '';
  for (const character of input) {
    const code = character.codePointAt(0) ?? 0;
    if (code >= ARABIC_INDIC_ZERO && code <= ARABIC_INDIC_ZERO + 9) {
      out += String(code - ARABIC_INDIC_ZERO);
    } else if (code >= EXTENDED_ARABIC_INDIC_ZERO && code <= EXTENDED_ARABIC_INDIC_ZERO + 9) {
      out += String(code - EXTENDED_ARABIC_INDIC_ZERO);
    } else if (character === '\u066b' || character === '\u060c') {
      // U+066B is the Arabic decimal separator; U+060C is an Arabic comma, which
      // shops use as a thousands separator.
      out += character === '\u066b' ? '.' : ',';
    } else if (character === '\u066c') {
      out += ','; // Arabic thousands separator
    } else {
      out += character;
    }
  }
  return out;
}

/** Why a cell could not be read as a number. */
export type NumberProblem = 'empty' | 'not-a-number' | 'negative' | 'too-many-decimals';

/** A parsed number, or the reason it is not one. */
export type ParsedNumber =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly problem: NumberProblem };

/** Parses a cell value that may already be a number or may be text. */
function rawText(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return value;
}

/**
 * Parses money into piasters.
 *
 * Accepts `18.50`, `18,50` (comma decimal, as some Arabic locales produce),
 * `1,234.50`, `١٨٫٥٠`, and a leading currency word is not accepted: a cell that
 * says "18.50 EGP" is a cell the shop typed by hand and the importer says so
 * instead of guessing which part is the number.
 */
export function parseMoneyToPiasters(value: string | number | boolean | null | undefined): ParsedNumber {
  const text = normalizeDigits(rawText(value)).trim();
  if (text === '') return { ok: false, problem: 'empty' };

  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1).trim() : text;

  // Strip thousands separators; a comma that is the only separator and is
  // followed by exactly two digits is a decimal comma.
  let cleaned = unsigned.replace(/[\s\u00a0']/g, '');
  const commaCount = (cleaned.match(/,/g) ?? []).length;
  const dotCount = (cleaned.match(/\./g) ?? []).length;
  if (commaCount > 0 && dotCount === 0) {
    const parts = cleaned.split(',');
    const last = parts[parts.length - 1];
    if (parts.length === 2 && last.length > 0 && last.length <= 2) {
      cleaned = `${parts[0]}.${last}`;
    } else {
      cleaned = parts.join('');
    }
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }

  if (!/^\d*(\.\d*)?$/.test(cleaned) || cleaned === '' || cleaned === '.') {
    return { ok: false, problem: 'not-a-number' };
  }

  const [wholePart = '0', fractionPart = ''] = cleaned.split('.');
  if (fractionPart.length > 2) return { ok: false, problem: 'too-many-decimals' };
  if (negative) return { ok: false, problem: 'negative' };

  const whole = wholePart === '' ? 0 : Number(wholePart);
  const fraction = fractionPart === '' ? 0 : Number(fractionPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(whole)) return { ok: false, problem: 'not-a-number' };

  return { ok: true, value: whole * 100 + fraction };
}

/** How many decimals a quantity may carry. Three is what a weight in grams needs. */
export const QUANTITY_DECIMALS = 3;

/**
 * Parses a quantity. Zero is not a quantity: a menu row with no quantity is a row
 * the shop did not finish, not a row that imports nothing.
 */
export function parseQuantity(value: string | number | boolean | null | undefined): ParsedNumber {
  const text = normalizeDigits(rawText(value)).trim();
  if (text === '') return { ok: false, problem: 'empty' };

  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1).trim() : text;
  const cleaned = unsigned.replace(/[\s\u00a0,]/g, '').replace(/\u066b/g, '.');
  if (!/^\d*(\.\d*)?$/.test(cleaned) || cleaned === '' || cleaned === '.') {
    return { ok: false, problem: 'not-a-number' };
  }
  const fraction = cleaned.split('.')[1] ?? '';
  if (fraction.length > QUANTITY_DECIMALS) return { ok: false, problem: 'too-many-decimals' };
  if (negative) return { ok: false, problem: 'negative' };

  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return { ok: false, problem: 'not-a-number' };
  return { ok: true, value: parsed };
}

/** Formats piasters as the sheet shows them: `18.50`. */
export function formatPiasters(piasters: number): string {
  const negative = piasters < 0;
  const abs = Math.abs(Math.trunc(piasters));
  return `${negative ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
