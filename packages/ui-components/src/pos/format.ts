import { toArabicIndicDigits } from '@packages/domain-printing';
import type { OpenInvoiceSummary } from '@packages/domain-sales';

/**
 * Time and wording as the till shows them.
 *
 * Money is not here on purpose: the shared money module formats it, with the
 * company's currency and the locale's numerals, so the screen and the paper
 * cannot disagree about a price.
 */

/**
 * A number for an input field, not for display.
 *
 * An amount the cashier types into is bare digits and a decimal point: putting
 * the currency inside the box would be something they have to delete before
 * typing. Everything a person *reads* goes through the shared money formatter.
 */
export function decimalInput(piasters: number): string {
  return (piasters / 100).toFixed(2);
}

/**
 * A count the way the screen writes numbers.
 *
 * Arabic-Indic digits when the till is in Arabic, Latin when it is in English.
 * The badge, the tab number and the "3 items" of a row all go through this, so
 * the screen never mixes ٣ with 3.
 */
export function localCount(value: number, numerals: 'arabic-indic' | 'latin' = 'latin'): string {
  const text = String(value);
  return numerals === 'arabic-indic' ? toArabicIndicDigits(text) : text;
}

/**
 * Local wall-clock time, 24h, always two digits: what a cashier checks a basket
 * by. The digits follow the language the screen is in, so a tab that reads
 * "بدأت ١٥:٢٦" does not sit next to a price written 15.26.
 */
export function formatClock(iso: string, numerals: 'arabic-indic' | 'latin' = 'latin'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const text = `${hours}:${minutes}`;
  return numerals === 'arabic-indic' ? toArabicIndicDigits(text) : text;
}

/**
 * The one line that tells a cashier what is still open, in the shop's own Arabic.
 *
 * Arabic counts in four forms and a shopkeeper says each of them: one invoice is
 * "فاتورة واحدة", two are "فاتورتان", three to ten are "فواتير", and eleven and
 * up go back to a single "فاتورة". Rendering "1 فواتير" is the kind of detail
 * that makes software feel foreign to the person using it.
 */
export function openInvoicesLabel(
  t: (key: string, vars?: Record<string, string | number>) => string,
  count: number,
  numerals: 'arabic-indic' | 'latin' = 'latin',
): string {
  if (count <= 0) return '';
  if (count === 1) return t('pos.openInvoices.one');
  if (count === 2) return t('pos.openInvoices.two');
  if (count <= 10) return t('pos.openInvoices.few', { count: localCount(count, numerals) });
  return t('pos.openInvoices.many', { count: localCount(count, numerals) });
}

/** What a row of the open-invoice list says about one invoice, in one line. */
export function invoiceSummaryLine(
  t: (key: string, vars?: Record<string, string | number>) => string,
  summary: OpenInvoiceSummary,
  numerals: 'arabic-indic' | 'latin' = 'latin',
): string {
  const items =
    summary.quantityCount === 1
      ? t('pos.openInvoices.itemsOne')
      : t('pos.openInvoices.itemsMany', { count: localCount(summary.quantityCount, numerals) });
  return t('pos.openInvoices.summary', {
    time: formatClock(summary.startedAt, numerals),
    items,
  });
}
