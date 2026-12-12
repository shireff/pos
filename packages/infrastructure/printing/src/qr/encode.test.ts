/**
 * QR encoder tests (Printing.md §5.2).
 *
 * The encoder is vendored, so these tests exist to notice if the vendored copy is
 * ever changed or replaced: a golden hash of the module grid, the finder patterns
 * a scanner locks onto, and the version actually chosen for a ZATCA payload.
 * The rendered outputs are additionally decoded by an independent decoder in
 * Printing.md §5.3; that check cannot run in CI, which is why this one pins the
 * matrix itself.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { encodeQrMatrix, QrEncodeError } from './encode';

const ZATCA_PAYLOAD =
  'ASLYtNix2YPYqSDYp9mE2LTYsdmCINmE2YTYqtis2KfYsdipAg8zMTAxMjM0NTY3MDAwMDMDFDIwMjYtMTItMTJUMDg6MzA6MDBaBAU4Mi41MAUENy41MA==';

/** The module grid as a string of '0'/'1', row by row. */
function gridOf(payload: string): { text: string; count: number } {
  const matrix = encodeQrMatrix(payload);
  let text = '';
  for (let row = 0; row < matrix.moduleCount; row++) {
    for (let column = 0; column < matrix.moduleCount; column++) text += matrix.isDark(row, column) ? '1' : '0';
  }
  return { text, count: matrix.moduleCount };
}

describe('encodeQrMatrix', () => {
  it('encodes a ZATCA payload as a square grid', () => {
    const { count } = gridOf(ZATCA_PAYLOAD);
    // 120 Base64 characters in byte mode at level M lands on version 9 (45x45).
    expect(count).toBe(45);
  });

  it('matches the golden module grid', () => {
    // Pinned so a changed or swapped vendored encoder fails here rather than
    // silently printing a code that scans to the wrong bytes.
    const { text } = gridOf(ZATCA_PAYLOAD);
    expect(createHash('sha256').update(text).digest('hex')).toBe(
      'bca9a77f06364f56ac6d9b27b4ee3e62c40a6f723050c578ae612ec16343042c',
    );
  });

  it('places the three finder patterns a scanner locks onto', () => {
    const matrix = encodeQrMatrix(ZATCA_PAYLOAD);
    const finder = (rowOffset: number, columnOffset: number): boolean => {
      // A finder is a 7x7 dark ring with a 5x5 light ring inside a 3x3 dark core.
      for (let row = 0; row < 7; row++) {
        for (let column = 0; column < 7; column++) {
          const onOuter = row === 0 || row === 6 || column === 0 || column === 6;
          const inCore = row >= 2 && row <= 4 && column >= 2 && column <= 4;
          const expected = onOuter || inCore;
          if (matrix.isDark(rowOffset + row, columnOffset + column) !== expected) return false;
        }
      }
      return true;
    };
    expect(finder(0, 0)).toBe(true);
    expect(finder(0, matrix.moduleCount - 7)).toBe(true);
    expect(finder(matrix.moduleCount - 7, 0)).toBe(true);
  });

  it('encodes short and long payloads at different sizes', () => {
    expect(gridOf('A').count).toBeLessThan(gridOf(ZATCA_PAYLOAD).count);
  });

  it('rejects an empty string instead of emitting a code that scans to nothing', () => {
    expect(() => encodeQrMatrix('')).toThrow(QrEncodeError);
  });
});
