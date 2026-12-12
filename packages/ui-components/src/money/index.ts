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

export function numeralsForLocale(locale: string): NumeralSystem {
  return locale === 'ar' ? 'arabic-indic' : 'latin';
}

export function formatMoneyFor(
  piasters: number,
  options: { numerals?: NumeralSystem; currencyCode: string },
): string {
  // No default currency: the product runs in Egypt, Saudi Arabia and wherever
  // the next market is, so a guessed symbol would be wrong somewhere.
  const label = CURRENCY_LABEL[options.currencyCode] ?? options.currencyCode;
  return `${formatAmount(piasters, options.numerals ?? 'arabic-indic')} ${label}`;
}

export type MoneyFormatter = (piasters: number) => string;

/**
 * The formatter a screen uses: the company's currency, the locale's numerals.
 * The currency comes from the shell (its company profile), never from the
 * screen, so one company's till cannot label another market's money.
 */
export function useMoney(currencyCode: string): MoneyFormatter {
  const { locale } = useLocale();
  const numerals = numeralsForLocale(locale);
  return (piasters: number) => formatMoneyFor(piasters, { numerals, currencyCode });
}
