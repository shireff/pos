import { formatAmount, type NumeralSystem } from '@packages/domain-printing';
import { useLocale } from '../i18n';

/**
 * Money on screen, formatted the way it is printed.
 *
 * The invoice and the receipt already format amounts through
 * @packages/domain-printing, with the tenant's numeral system and the currency
 * the shop writes on paper. A screen that formatted its own way made the cashier
 * translate between the screen and the paper, so the screen uses the same
 * formatter, the same numerals and the same label: ج.م, not the ISO code.
 */
const CURRENCY_LABEL: Record<string, string> = {
  EGP: 'ج.م',
  SAR: 'ر.س',
  AED: 'د.إ',
  USD: '$',
  EUR: '€',
};

/**
 * The ISO code in, the label the shop writes on paper out. One map, so the
 * screen and the printed receipt cannot label the same money differently.
 */
export function currencyLabel(currencyCode: string): string {
  return CURRENCY_LABEL[currencyCode] ?? currencyCode;
}

export function numeralsForLocale(locale: string): NumeralSystem {
  return locale === 'ar' ? 'arabic-indic' : 'latin';
}

export function formatMoneyFor(
  piasters: number,
  options: { numerals?: NumeralSystem; currencyCode: string },
): string {
  // No default currency: the product runs in Egypt, Saudi Arabia and wherever
  // the next market is, so a guessed symbol would be wrong somewhere.
  return `${formatAmount(piasters, options.numerals ?? 'arabic-indic')} ${currencyLabel(options.currencyCode)}`;
}

export type MoneyFormatter = (piasters: number) => string;

/**
 * Shown when the company profile has not arrived. Never a guessed symbol: an
 * empty amount is a visible gap, a wrong one is a wrong price.
 */
export const UNKNOWN_MONEY = '—';

/**
 * The formatter a screen uses: the company's currency, the locale's numerals.
 * The currency comes from the shell (its company profile), never from the
 * screen, so one company's till cannot label another market's money.
 */
export function useMoney(currencyCode: string | null): MoneyFormatter {
  const { locale } = useLocale();
  const numerals = numeralsForLocale(locale);
  if (!currencyCode) return () => UNKNOWN_MONEY;
  return (piasters: number) => formatMoneyFor(piasters, { numerals, currencyCode });
}
