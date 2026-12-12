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
/**
 * The label a market writes on its money, per language.
 *
 * A page carries one language, so it carries that language's money label too: an
 * Arabic invoice writes ج.م and an English one writes EGP, which is what the
 * reference sheet shows and what an inspector reads off a tax document. The
 * symbol is used where it is the same word in both languages ($, €).
 */
const CURRENCY_LABEL: Record<string, { readonly ar: string; readonly en: string }> = {
  EGP: { ar: 'ج.م', en: 'EGP' },
  SAR: { ar: 'ر.س', en: 'SAR' },
  AED: { ar: 'د.إ', en: 'AED' },
  USD: { ar: '$', en: '$' },
  EUR: { ar: '€', en: '€' },
};

/**
 * The ISO code in, the label the shop writes on paper out. One map, so the
 * screen and the printed receipt cannot label the same money differently.
 */
export function currencyLabel(currencyCode: string, locale: 'ar' | 'en' = 'ar'): string {
  const entry = CURRENCY_LABEL[currencyCode];
  if (!entry) return currencyCode;
  return locale === 'ar' ? entry.ar : entry.en;
}

export function numeralsForLocale(locale: string): NumeralSystem {
  return locale === 'ar' ? 'arabic-indic' : 'latin';
}

export function formatMoneyFor(
  piasters: number,
  options: { numerals?: NumeralSystem; currencyCode: string; locale?: 'ar' | 'en' },
): string {
  // No default currency: the product runs in Egypt, Saudi Arabia and wherever
  // the next market is, so a guessed symbol would be wrong somewhere.
  return `${formatAmount(piasters, options.numerals ?? 'arabic-indic')} ${currencyLabel(
    options.currencyCode,
    options.locale ?? 'ar',
  )}`;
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
  return (piasters: number) =>
    formatMoneyFor(piasters, { numerals, currencyCode, locale: locale === 'ar' ? 'ar' : 'en' });
}
