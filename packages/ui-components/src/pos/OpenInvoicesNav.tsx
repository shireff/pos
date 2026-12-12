import { Icon } from '../components/Icon';
import { useLocale, useT } from '../i18n';
import { numeralsForLocale } from '../money';
import type { OpenInvoiceSummary } from '@packages/domain-sales';
import { invoiceSummaryLine, localCount, openInvoicesLabel } from './format';

/**
 * The one control that reaches everything still open on this till.
 *
 * It exists only when something is open: with nothing open there is no badge, no
 * number and no highlight, so the header stays quiet and the control means
 * something when it appears. The count is written out in words as well as shown
 * as a number, because the person reading it should not have to work out what
 * the badge is counting.
 */
export function OpenInvoicesButton({
  count,
  onOpen,
}: {
  count: number;
  onOpen: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const numerals = numeralsForLocale(locale);
  if (count <= 0) return null;
  return (
    <button
      type="button"
      className="pos-open-invoices"
      onClick={onOpen}
      aria-label={t('pos.openInvoices.openList', { count: localCount(count, numerals) })}
      data-open-invoices={count}
    >
      <Icon name="receipt" size={20} />
      <span>{openInvoicesLabel(t, count, numerals)}</span>
      <span className="pos-open-invoices__count" aria-hidden="true">
        {localCount(count, numerals)}
      </span>
    </button>
  );
}

/**
 * The invoices on screen, one tab each, so a cashier can go back to the customer
 * who is still standing there.
 *
 * A tab says what someone needs to choose between two open invoices: when it was
 * started, how many items are in it, what it comes to, and whether a customer is
 * attached. The invoice being rung up is the selected one, and it is the only tab
 * that is filled in, so "where am I" is never a question.
 */
export function OpenInvoiceTabs({
  summaries,
  currentId,
  onSelect,
  onNew,
  money,
  numerals,
}: {
  summaries: OpenInvoiceSummary[];
  currentId: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  /** The screen's money formatter: the company's currency, the locale's numerals. */
  money: (piasters: number) => string;
  /** The digit shapes the language uses, for the clock on a tab. */
  numerals: 'arabic-indic' | 'latin';
}) {
  const t = useT();
  // With one invoice there is nothing to navigate between, and a row of one tab
  // is just noise above the basket.
  const showTabs = summaries.length > 1;
  return (
    <div className="pos-invoice-bar">
      <div className="pos-invoice-tabs" role="tablist" aria-label={t('pos.openInvoices.title')}>
        {showTabs &&
          summaries.map((summary, index) => {
            const active = summary.id === currentId;
            return (
              <button
                key={summary.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`pos-invoice-tab${active ? ' is-active' : ''}`}
                onClick={() => onSelect(summary.id)}
              >
                <span className="pos-invoice-tab__name">
                  {t('pos.openInvoices.tab', { number: localCount(index + 1, numerals) })}
                  {summary.customerName ? ` · ${summary.customerName}` : ''}
                </span>
                <span className="pos-invoice-tab__meta">
                  {invoiceSummaryLine(t, summary, numerals)} · {money(summary.totalPiasters)}
                </span>
              </button>
            );
          })}
      </div>
      <button type="button" className="btn btn-secondary pos-invoice-new" onClick={onNew}>
        <Icon name="plus" size={18} />
        {t('pos.openInvoices.new')}
      </button>
    </div>
  );
}
