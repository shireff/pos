import { useState } from 'react';
import type { OpenInvoiceSummary } from '@packages/domain-sales';
import { EmptyState, Modal } from '../components/ui';
import { Icon } from '../components/Icon';
import { useT } from '../i18n';
import { invoiceSummaryLine, localCount } from './format';

/**
 * Everything still open on this till, in one place.
 *
 * This is the answer to "which invoice did I leave half done". It is reached from
 * one control, it lists what a person needs to choose between two invoices, and
 * it is the only place an invoice can be thrown away.
 *
 * Throwing one away asks first, in words that say what will be lost, because the
 * cashier is about to lose the work of the last two minutes and there is no undo.
 */
export function OpenInvoicesPanel({
  open,
  onClose,
  summaries,
  currentId,
  unreadable,
  onSelect,
  onDiscard,
  onNew,
  money,
  numerals,
}: {
  open: boolean;
  onClose: () => void;
  summaries: OpenInvoiceSummary[];
  currentId: string;
  /** Invoices the device held but could not be read back. Said out loud, never hidden. */
  unreadable: number;
  onSelect: (id: string) => void;
  onDiscard: (id: string) => void;
  onNew: () => void;
  /** The screen's money formatter: the company's currency, the locale's numerals. */
  money: (piasters: number) => string;
  /** The digit shapes the language uses, for the clock on a row. */
  numerals: 'arabic-indic' | 'latin';
}) {
  const t = useT();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const close = () => {
    setConfirmingId(null);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('pos.openInvoices.title')}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary btn-lg" onClick={onNew}>
            <Icon name="plus" size={18} />
            {t('pos.openInvoices.new')}
          </button>
          <button type="button" className="btn btn-lg" onClick={close}>
            {t('pos.openInvoices.done')}
          </button>
        </>
      }
    >
      {unreadable > 0 && (
        <div className="alert alert-error" role="alert">
          <Icon name="alert-triangle" size={18} />
          <span>{t('pos.openInvoices.unreadable', { count: localCount(unreadable, numerals) })}</span>
        </div>
      )}

      {summaries.length === 0 ? (
        <EmptyState
          icon={<Icon name="receipt" size={24} />}
          title={t('pos.openInvoices.empty')}
          desc={t('pos.openInvoices.emptyHint')}
        />
      ) : (
        <ul className="pos-open-invoices-list">
          {summaries.map((summary, index) => {
            const confirming = confirmingId === summary.id;
            return (
              <li key={summary.id} className="pos-open-invoices-row">
                <div className="pos-open-invoices-row__main">
                  <strong>
                    {t('pos.openInvoices.tab', { number: localCount(index + 1, numerals) })}
                    {summary.id === currentId ? ` · ${t('pos.openInvoices.onScreen')}` : ''}
                  </strong>
                  <span className="section-label">{invoiceSummaryLine(t, summary, numerals)}</span>
                  <span className="section-label">
                    {summary.customerName ?? t('pos.openInvoices.noCustomer')}
                  </span>
                  <strong className="num">
                    {money(summary.totalPiasters)}
                  </strong>
                </div>

                {confirming ? (
                  <div className="pos-open-invoices-confirm" role="alertdialog">
                    <span>{t('pos.openInvoices.discardQuestion')}</span>
                    <button
                      type="button"
                      className="btn btn-danger btn-lg"
                      onClick={() => {
                        setConfirmingId(null);
                        onDiscard(summary.id);
                      }}
                    >
                      {t('pos.openInvoices.discardYes')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-lg"
                      onClick={() => setConfirmingId(null)}
                    >
                      {t('pos.openInvoices.discardNo')}
                    </button>
                  </div>
                ) : (
                  <div className="pos-open-invoices-row__actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      onClick={() => {
                        onSelect(summary.id);
                        close();
                      }}
                    >
                      {t('pos.openInvoices.open')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-lg"
                      onClick={() => setConfirmingId(summary.id)}
                    >
                      {t('pos.openInvoices.discard')}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
