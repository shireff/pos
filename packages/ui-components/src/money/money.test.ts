import { describe, expect, it } from 'vitest';
import { currencyLabel, formatMoneyFor, numeralsForLocale } from './index';

describe('money on screen matches money on paper', () => {
  it('labels the amount the way the invoice does, not with the ISO code', () => {
    expect(formatMoneyFor(9050, { currencyCode: 'EGP' })).toBe('٩٠٫٥٠ ج.م');
    expect(formatMoneyFor(9050, { numerals: 'latin', currencyCode: 'EGP' })).toBe('90.50 ج.م');
  });

  it('follows the locale numerals the invoice follows', () => {
    expect(numeralsForLocale('ar')).toBe('arabic-indic');
    expect(numeralsForLocale('en')).toBe('latin');
    expect(formatMoneyFor(100000, { numerals: numeralsForLocale('en'), currencyCode: 'EGP' })).toBe('1,000.00 ج.م');
  });

  it('uses the shop currency when the tenant is not on EGP', () => {
    expect(formatMoneyFor(25000, { currencyCode: 'SAR' })).toBe('٢٥٠٫٠٠ ر.س');
  });
});

describe('currencyLabel', () => {
  it('gives the label the paper uses in Arabic and the ISO code in English', () => {
    expect(currencyLabel('EGP')).toBe('ج.م');
    expect(currencyLabel('SAR')).toBe('ر.س');
    expect(currencyLabel('EGP', 'en')).toBe('EGP');
    expect(currencyLabel('KWD')).toBe('KWD');
  });
});
