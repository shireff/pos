/**
 * The QR encoder, checked against an independent implementation (Printing.md §5).
 *
 * The fixtures in `qr.fixtures.json` were produced by the `qrcode` package for
 * byte-mode payloads, and each one pins the version, the chosen mask and every
 * module. Comparing whole matrices is the point: a single misplaced timing
 * module or a wrong mask still produces a symbol that looks like a QR code, and
 * only a whole-matrix comparison catches it.
 */
import { describe, expect, it } from 'vitest';
import { alignmentPatternPositions, encodeQr, matrixToRows, pickVersion, type QrEcc } from './encode';
import fixtures from './qr.fixtures.json';

interface Fixture {
  readonly name: string;
  readonly text: string;
  readonly ecc: QrEcc;
  readonly version: number;
  readonly mask: number;
  readonly size: number;
  readonly rows: readonly string[];
}

const cases = fixtures as unknown as readonly Fixture[];

describe('encodeQr', () => {
  for (const fixture of cases) {
    it(`matches the reference matrix for ${fixture.name}`, () => {
      const matrix = encodeQr(fixture.text, { ecc: fixture.ecc });
      expect(matrix.version).toBe(fixture.version);
      expect(matrix.size).toBe(fixture.size);
      expect(matrix.mask).toBe(fixture.mask);
      expect(matrixToRows(matrix)).toEqual(fixture.rows);
    });
  }

  it('carries a real ZATCA phase-1 payload in one symbol', () => {
    const qr = encodeQr(fixtures[1].text);
    expect(qr.version).toBeLessThanOrEqual(10);
    expect(qr.size).toBe(qr.version * 4 + 17);
  });

  it('grows the symbol rather than truncating a longer payload', () => {
    const short = encodeQr('short');
    const long = encodeQr('x'.repeat(400));
    expect(long.version).toBeGreaterThan(short.version);
    expect(long.modules.flat().filter(Boolean).length).toBeGreaterThan(0);
  });

  it('refuses a payload that does not fit instead of emitting a broken symbol', () => {
    expect(() => encodeQr('x'.repeat(3000), { maxVersion: 10 })).toThrow(/do not fit/);
  });

  it('picks the smallest version that holds the payload', () => {
    expect(pickVersion(1, 'M')).toBe(1);
    // 16 data codewords at version 1/M carry 14 bytes of payload after the header.
    expect(pickVersion(15, 'M')).toBe(2);
  });

  it('derives the alignment pattern grid the spec prescribes', () => {
    expect(alignmentPatternPositions(1)).toEqual([]);
    expect(alignmentPatternPositions(2)).toEqual([6, 18]);
    expect(alignmentPatternPositions(7)).toEqual([6, 22, 38]);
    expect(alignmentPatternPositions(32)).toEqual([6, 34, 60, 86, 112, 138]);
  });

  it('has a finder pattern in three corners of every symbol', () => {
    const { modules, size } = encodeQr('finder check');
    const finderAt = (x0: number, y0: number): boolean => {
      // 7×7 finder: dark border, light ring, 3×3 dark centre.
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          const distance = Math.max(Math.abs(x - 3), Math.abs(y - 3));
          const expected = distance !== 2;
          if (modules[y0 + y][x0 + x] !== expected) return false;
        }
      }
      return true;
    };
    expect(finderAt(0, 0)).toBe(true);
    expect(finderAt(size - 7, 0)).toBe(true);
    expect(finderAt(0, size - 7)).toBe(true);
  });
});
