/**
 * A Code 128 decoder, used to prove a printed label can be read.
 *
 * A barcode encoder that agrees with itself proves nothing: the question a shop
 * asks is whether the scanner reads the paper. So the test draws the encoded
 * modules into the same monochrome bitmap the thermal path prints, at the dot
 * width a cheap 203dpi head can actually resolve, and this decoder reads the
 * bitmap back. If it cannot recover the characters, the label is not done.
 *
 * It decodes from a single row of dots, which is what a laser scanner sees: the
 * widths of the bars and spaces in one horizontal sweep.
 */
import { CODE128_PATTERNS } from './code128-table';

/** The width signature of a pattern: the six element widths as one string. */
function signature(pattern: string): string {
  return [...pattern].map((symbol) => symbol.toLowerCase().charCodeAt(0) - 96).join('');
}

/** Pattern index by width signature, so a run of widths maps back to a value. */
const BY_SIGNATURE = new Map<string, number>(
  CODE128_PATTERNS.map((pattern, value) => [signature(pattern), value]),
);

/** Raised when a row of dots is not a readable Code 128 symbol. */
export class BarcodeDecodeError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'BarcodeDecodeError';
  }
}

/**
 * Reads one row of dots into module widths, starting at the first bar.
 *
 * `moduleDots` is how many dots one module was drawn at, and is what turns run
 * lengths back into module widths. A run that is not a whole number of modules is
 * rounded to the nearest, which is what a scanner's edge detection does too.
 */
export function runLengths(row: readonly boolean[], moduleDots: number): number[] {
  const start = row.indexOf(true);
  if (start < 0) throw new BarcodeDecodeError('the row contains no bars');

  const runs: number[] = [];
  let current = row[start];
  let length = 0;
  for (let index = start; index < row.length; index++) {
    if (row[index] === current) {
      length++;
      continue;
    }
    runs.push(Math.max(1, Math.round(length / moduleDots)));
    current = row[index];
    length = 1;
  }
  runs.push(Math.max(1, Math.round(length / moduleDots)));
  return runs;
}

/** Decodes one row of dots back to the characters the symbol carries. */
export function decodeCode128Row(row: readonly boolean[], moduleDots = 1): string {
  const runs = runLengths(row, moduleDots);
  const values: number[] = [];

  for (let index = 0; index + 6 <= runs.length; index += 6) {
    const window = runs.slice(index, index + 6);
    const value = BY_SIGNATURE.get(window.join(''));
    if (value === undefined) {
      if (values.length > 0) break;
      throw new BarcodeDecodeError(`unrecognised pattern ${window.join('')} at element ${index}`);
    }
    values.push(value);
    if (value === 106) break;
  }

  if (values.length < 3) throw new BarcodeDecodeError('the symbol is too short to hold a character');
  if (values[0] !== 104) throw new BarcodeDecodeError(`expected a subset-B start, got ${values[0]}`);

  const stopIndex = values.indexOf(106);
  const body = stopIndex > 0 ? values.slice(1, stopIndex) : values.slice(1);
  if (body.length === 0) throw new BarcodeDecodeError('the symbol carries no data');

  const check = body[body.length - 1];
  const data = body.slice(0, -1);
  const expected = (104 + data.reduce((sum, value, index) => sum + value * (index + 1), 0)) % 103;
  if (check !== expected) {
    throw new BarcodeDecodeError(`check symbol ${check} does not match the computed ${expected}`);
  }

  return data.map((value) => String.fromCharCode(value + 32)).join('');
}
