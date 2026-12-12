import { describe, expect, it } from 'vitest';
import { formatPiasters, parseMoneyToPiasters, parseQuantity } from './numbers';

describe('money from a sheet cell', () => {
  it('reads a decimal as exact piasters, without a float in between', () => {
    expect(parseMoneyToPiasters('18.50')).toEqual({ ok: true, value: 1850 });
    expect(parseMoneyToPiasters('18.5')).toEqual({ ok: true, value: 1850 });
    expect(parseMoneyToPiasters(18.5)).toEqual({ ok: true, value: 1850 });
    expect(parseMoneyToPiasters('0')).toEqual({ ok: true, value: 0 });
    // The case that makes float arithmetic wrong: 0.1 + 0.2 is not 0.3.
    expect(parseMoneyToPiasters('0.07')).toEqual({ ok: true, value: 7 });
  });

  it('reads the separators a shop actually types', () => {
    expect(parseMoneyToPiasters('1,234.50')).toEqual({ ok: true, value: 123450 });
    expect(parseMoneyToPiasters('18,50')).toEqual({ ok: true, value: 1850 });
    expect(parseMoneyToPiasters('1 234.50')).toEqual({ ok: true, value: 123450 });
  });

  it('reads Arabic-Indic digits and the Arabic decimal separator', () => {
    expect(parseMoneyToPiasters('١٨٫٥٠')).toEqual({ ok: true, value: 1850 });
    expect(parseMoneyToPiasters('١٢٣٤')).toEqual({ ok: true, value: 123400 });
  });

  it('refuses what it cannot read instead of guessing', () => {
    expect(parseMoneyToPiasters('')).toEqual({ ok: false, problem: 'empty' });
    expect(parseMoneyToPiasters('18.50 EGP')).toEqual({ ok: false, problem: 'not-a-number' });
    expect(parseMoneyToPiasters('-5')).toEqual({ ok: false, problem: 'negative' });
    expect(parseMoneyToPiasters('18.505')).toEqual({ ok: false, problem: 'too-many-decimals' });
  });

  it('formats piasters the way the sheet shows them', () => {
    expect(formatPiasters(1850)).toBe('18.50');
    expect(formatPiasters(7)).toBe('0.07');
    expect(formatPiasters(0)).toBe('0.00');
  });
});

describe('quantity from a sheet cell', () => {
  it('accepts whole and fractional quantities', () => {
    expect(parseQuantity('12')).toEqual({ ok: true, value: 12 });
    expect(parseQuantity('1.250')).toEqual({ ok: true, value: 1.25 });
    expect(parseQuantity(3)).toEqual({ ok: true, value: 3 });
  });

  it('refuses a negative quantity and more than three decimals', () => {
    expect(parseQuantity('-1')).toEqual({ ok: false, problem: 'negative' });
    expect(parseQuantity('1.2345')).toEqual({ ok: false, problem: 'too-many-decimals' });
    expect(parseQuantity('')).toEqual({ ok: false, problem: 'empty' });
  });
});
