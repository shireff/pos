import { describe, expect, it } from 'vitest';
import {
  PURPOSE_CHIP_DEPOSIT,
  PURPOSE_CHIP_PREPAID,
  balanceColumns,
  drawerState,
  formatPiasters,
  isPurposeChip,
  parseAmountToPiasters,
  purposeOf,
} from './view';

describe('reading an amount off a keypad', () => {
  it('accepts what a person actually types', () => {
    expect(parseAmountToPiasters('150')).toBe(15000);
    expect(parseAmountToPiasters('150.5')).toBe(15050);
    expect(parseAmountToPiasters('150.50')).toBe(15050);
    expect(parseAmountToPiasters('1,234.56')).toBe(123456);
    expect(parseAmountToPiasters(' ٥٠٠ ')).toBe(50000);
    expect(parseAmountToPiasters('٥٠٠٫٥٠')).toBe(50050);
  });

  it('keeps the piaster instead of rounding it away', () => {
    expect(parseAmountToPiasters('19.99')).toBe(1999);
    expect(parseAmountToPiasters('0.07')).toBe(7);
  });

  it('refuses what is not an amount', () => {
    expect(parseAmountToPiasters('')).toBeNull();
    expect(parseAmountToPiasters('abc')).toBeNull();
    expect(parseAmountToPiasters('12.345')).toBeNull();
    expect(parseAmountToPiasters('-5')).toBeNull();
    expect(parseAmountToPiasters('1.2.3')).toBeNull();
  });
});

describe('printing a balance', () => {
  it('formats piasters with two decimals and grouping', () => {
    expect(formatPiasters(15000)).toBe('150.00');
    expect(formatPiasters(123456)).toBe('1,234.56');
    expect(formatPiasters(7)).toBe('0.07');
    expect(formatPiasters(-5000)).toBe('-50.00');
  });

  it('puts a balance in the column it belongs in', () => {
    const base = {
      accountId: 'a',
      code: '1111.1',
      name: 'خزينة',
      type: 'asset' as const,
      openingSignedPiasters: 0,
      periodDebitPiasters: 15000,
      periodCreditPiasters: 0,
    };
    expect(balanceColumns({ ...base, closingSignedPiasters: 15000 })).toEqual({
      debit: '150.00',
      credit: '',
    });
    expect(balanceColumns({ ...base, closingSignedPiasters: -15000 })).toEqual({
      debit: '',
      credit: '150.00',
    });
  });

  it('says a drawer is short rather than only colouring it', () => {
    expect(drawerState(0)).toBe('empty');
    expect(drawerState(15000)).toBe('positive');
    expect(drawerState(-100)).toBe('short');
  });
});

describe('the chips that are not expense categories', () => {
  it('turns a prepayment chip into the prepayment purpose', () => {
    expect(purposeOf(PURPOSE_CHIP_PREPAID)).toBe('prepaid_expense');
    expect(isPurposeChip(PURPOSE_CHIP_PREPAID)).toBe(true);
  });

  it('turns a deposit chip into the deposit purpose', () => {
    expect(purposeOf(PURPOSE_CHIP_DEPOSIT)).toBe('deposit_paid');
    expect(isPurposeChip(PURPOSE_CHIP_DEPOSIT)).toBe(true);
  });

  it('leaves a shop category a category, so it still posts to its own account', () => {
    expect(purposeOf('cat-1')).toBeNull();
    expect(isPurposeChip('cat-1')).toBe(false);
    expect(purposeOf(null)).toBeNull();
    expect(isPurposeChip(null)).toBe(false);
  });
});
