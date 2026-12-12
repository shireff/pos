import { describe, expect, it } from 'vitest';
import { encodeBarcode, chooseSymbology } from './index';
import { code128CheckSum, encodeCode128B } from './code128';
import { encodeEan13, encodeEan8, isValidEanCheckDigit } from './ean';
import { decodeCode128Row } from './decode';

/** Draws a module pattern into a row of dots, the way a thermal head would. */
const rowFor = (modules: readonly boolean[], moduleDots: number, quietModules = 10): boolean[] => {
  const row: boolean[] = [];
  for (let index = 0; index < quietModules * moduleDots; index++) row.push(false);
  for (const module of modules) for (let dot = 0; dot < moduleDots; dot++) row.push(module);
  for (let index = 0; index < quietModules * moduleDots; index++) row.push(false);
  return row;
};

describe('choosing a symbology', () => {
  it('keeps a code the product already carries as the symbology it is', () => {
    // A supplier's EAN-13 is drawn as EAN-13, never re-encoded as something else.
    expect(chooseSymbology('6221031001239')).toBe('ean13');
    expect(chooseSymbology('12345670')).toBe('ean8');
  });

  it('draws an invented code as Code 128, so nobody has to compute a check digit', () => {
    expect(chooseSymbology('TEA-250')).toBe('code128');
    expect(chooseSymbology('A000001')).toBe('code128');
    // 13 digits that are not a valid EAN: the check digit is wrong, so it is not
    // an EAN and must not be drawn as one.
    expect(chooseSymbology('6221031001235')).toBe('code128');
  });
});

describe('Code 128', () => {
  it('computes the weighted modulo-103 check symbol', () => {
    // Start B (104) plus one character: the check is (104 + value) % 103.
    expect(code128CheckSum([104, 33])).toBe((104 + 33) % 103);
    // A longer string weights each character by its position.
    expect(code128CheckSum([104, 52, 37, 33])).toBe((104 + 52 + 37 * 2 + 33 * 3) % 103);
  });

  it('draws every symbol at eleven modules, which is what makes it self-clocking', () => {
    const modules = encodeCode128B('TEA-250');
    // start + 7 characters + check + stop(13) + termination(2)
    expect(modules.length).toBe((1 + 7 + 1) * 11 + 13 + 2);
  });

  it('refuses a character it cannot encode instead of transliterating it', () => {
    expect(() => encodeCode128B('شاي')).toThrow(/only printable ASCII/);
    expect(() => encodeCode128B('')).toThrow(/empty/);
  });
});

describe('a label printed on paper can be read back', () => {
  it('decodes the code off a bitmap row at two dots per module', () => {
    for (const code of ['TEA-250', 'A000001', '12-34-56', 'SKU 9000']) {
      const encoded = encodeBarcode(code);
      const row = rowFor(encoded.modules, 2);
      expect(decodeCode128Row(row, 2)).toBe(code);
    }
  });

  it('decodes at one dot per module, the worst a cheap head resolves', () => {
    const encoded = encodeBarcode('A000042');
    expect(decodeCode128Row(rowFor(encoded.modules, 1), 1)).toBe('A000042');
  });

  it('fails loudly when the row is not a symbol, rather than returning nonsense', () => {
    expect(() => decodeCode128Row([false, false, false])).toThrow(/no bars/);
    expect(() => decodeCode128Row(rowFor(encodeBarcode('TEA-250').modules, 2).slice(0, 40), 2)).toThrow();
  });
});

describe('EAN', () => {
  it('verifies the check digit rather than recomputing it', () => {
    expect(isValidEanCheckDigit('6221031001239')).toBe(true);
    expect(isValidEanCheckDigit('6221031001235')).toBe(false);
  });

  it('draws the 95 modules an EAN-13 is made of, with its guards', () => {
    const modules = encodeEan13('6221031001239');
    expect(modules.length).toBe(95);
    expect(modules.slice(0, 3)).toEqual([true, false, true]);
    expect(modules.slice(45, 50)).toEqual([false, true, false, true, false]);
    expect(modules.slice(-3)).toEqual([true, false, true]);
  });

  it('draws the 67 modules an EAN-8 is made of', () => {
    expect(encodeEan8('12345670').length).toBe(67);
  });

  it('refuses a code with a wrong check digit instead of printing something that will not scan', () => {
    expect(() => encodeEan13('6221031001235')).toThrow(/check digit/);
  });
});
