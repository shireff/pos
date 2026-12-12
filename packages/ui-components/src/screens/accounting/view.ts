/**
 * What the accounting screen computes before it draws anything.
 *
 * Kept out of the component so the parts that can be wrong are testable without
 * rendering: reading an amount a person typed on a phone keypad, and printing a
 * balance in the column it belongs in.
 */
import type { ExpenseCategory, TrialBalanceRow, Voucher } from './api';

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXTENDED_ARABIC_INDIC = '۰۱۲۳۴۵۶۷۸۹';

/** A person types ٥٠٠ or 500 or ٥٠٠٫٥٠; all three are the same amount. */
export function normaliseDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(EXTENDED_ARABIC_INDIC.indexOf(digit)))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
}

/**
 * The amount in piasters, or null when what was typed is not an amount.
 *
 * Parsed by hand rather than through Number: `Math.round(Number(text) * 100)`
 * turns 19.99 into 1998.9999999999998 and rounds a piaster away, and a voucher
 * that is one piaster off is a voucher that does not reconcile.
 */
export function parseAmountToPiasters(input: string): number | null {
  const text = normaliseDigits(input).trim().replace(/[,\s]/g, '');
  if (text === '') return null;
  if (!/^\d+(\.\d{0,2})?$/.test(text)) return null;
  const [poundsPart, qirshPart = ''] = text.split('.');
  const pounds = Number(poundsPart);
  if (!Number.isSafeInteger(pounds)) return null;
  const qirsh = Number(qirshPart.padEnd(2, '0'));
  const piasters = pounds * 100 + qirsh;
  return Number.isSafeInteger(piasters) ? piasters : null;
}

/** 15000 -> "150.00". Grouped, never with a currency word inside the number. */
export function formatPiasters(piasters: number): string {
  const negative = piasters < 0;
  const absolute = Math.abs(piasters);
  const pounds = Math.floor(absolute / 100);
  const qirsh = String(absolute % 100).padStart(2, '0');
  const grouped = pounds.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}.${qirsh}`;
}

/** One line a shopkeeper reads: "سند صرف PV-000002 — مكتبة النور — 60.00". */
export function describeVoucher(voucher: Voucher): string {
  return `${voucher.seriesNumber} - ${voucher.partyName} - ${formatPiasters(voucher.amountPiasters)}`;
}

/**
 * The two chips on the payment form that are not expense categories.
 *
 * Rent paid three months ahead and a deposit paid are assets, not costs, so they
 * cannot be categories: they pick 116 مصروفات مدفوعة مقدماً and 117 أمانات مدفوعة
 * by purpose. The chip id says which, and nothing else on the form changes.
 */
export const PURPOSE_CHIP_PREPAID = 'purpose:prepaid_expense';
export const PURPOSE_CHIP_DEPOSIT = 'purpose:deposit_paid';

/** Whether the chosen chip is a purpose rather than one of the shop's categories. */
export function isPurposeChip(id: string | null): boolean {
  return id !== null && id.startsWith('purpose:');
}

/** The purpose a chip stands for, or null when the chip is a category. */
export function purposeOf(id: string | null): 'prepaid_expense' | 'deposit_paid' | null {
  if (id === PURPOSE_CHIP_PREPAID) return 'prepaid_expense';
  if (id === PURPOSE_CHIP_DEPOSIT) return 'deposit_paid';
  return null;
}

/** The chips, in the order the shop seeded them, with the owner's additions after. */
export function categoryChips(
  categories: readonly ExpenseCategory[],
  locale: 'ar' | 'en' = 'ar',
): Array<{ id: string; label: string }> {
  // A category has both names on the record; the screen shows the one the shop
  // is reading in, so an English voucher does not read Arabic chips.
  return categories.map((category) => ({
    id: category.id,
    label: locale === 'en' ? (category.nameEn ?? category.name) : category.name,
  }));
}

/**
 * A trial balance row in its two columns.
 *
 * The balance goes in the debit column when it is a debit balance, in the credit
 * column when it is a credit one. This is the only screen where the words appear,
 * and they appear as column headings, not as something the person has to say.
 */
export function balanceColumns(row: TrialBalanceRow): { debit: string; credit: string } {
  if (row.closingSignedPiasters >= 0) {
    return { debit: formatPiasters(row.closingSignedPiasters), credit: '' };
  }
  return { debit: '', credit: formatPiasters(-row.closingSignedPiasters) };
}

/** Whether a drawer is short, which the screen says out loud instead of colouring only. */
export function drawerState(closingPiasters: number): 'empty' | 'positive' | 'short' {
  if (closingPiasters === 0) return 'empty';
  return closingPiasters > 0 ? 'positive' : 'short';
}
