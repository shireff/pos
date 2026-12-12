import { useState } from 'react';
import type { OpenInvoiceSummary } from '@packages/domain-sales';
import { Field, Modal } from '../components/ui';
import { Icon } from '../components/Icon';
import { useT } from '../i18n';
import { invoiceSummaryLine, localCount } from './format';

/**
 * Closing the shift, and the invoices that would otherwise be lost with it.
 *
 * A shift close counts the drawer. An invoice still open is money the drawer has
 * taken but the day has not booked, so the close does not go ahead quietly: it
 * names every open invoice and asks what to do with each one, and the button
 * that ends the shift stays off until they are settled. Refusing with a reason
 * and a way forward is the whole point: a cashier at the end of a long day must
 * not be able to leave an unfinished invoice behind by accident, and must not be
 * stuck either.
 */
export function ShiftCloseDialog({
  open,
  onClose,
  openingCashPiasters,
  closingCash,
  onClosingCashChange,
  summaries,
  onCompleteInvoice,
  onDiscardInvoice,
  busyInvoiceId,
  onCloseShift,
  busy,
  error,
  money,
  numerals,
}: {
  open: boolean;
  onClose: () => void;
  openingCashPiasters: number;
  closingCash: string;
  onClosingCashChange: (value: string) => void;
  summaries: OpenInvoiceSummary[];
  onCompleteInvoice: (id: string) => void;
  onDiscardInvoice: (id: string) => void;
  busyInvoiceId: string | null;
  onCloseShift: () => void;
  busy: boolean;
  error: string | null;
  /** The screen's money formatter: the company's currency, the locale's numerals. */
  money: (piasters: number) => string;
  /** The digit shapes the language uses, for the clock on a row. */
  numerals: 'arabic-indic' | 'latin';
}) {
  const t = useT();
  const blocked = summaries.length > 0;
  // Throwing an invoice away loses what is in it, so it asks first, in the words
  // a shopkeeper would use, on the row the cashier pressed.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('pos.closeShift')}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary btn-lg" onClick={onClose}>
            {t('pos.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={onCloseShift}
            disabled={blocked || busy}
            title={blocked ? t('pos.shiftClose.blockedHint') : undefined}
          >
            {busy ? t('pos.processing') : t('pos.shiftClose.confirm')}
          </button>
        </>
      }
    >
      <div className="row-between">
        <span className="section-label">{t('pos.openingCash')}</span>
        <span className="num">
          {money(openingCashPiasters)}
        </span>
      </div>

      <Field label={t('pos.actualCash')} hint={t('pos.shiftClose.cashHint')}>
        <input
          className="form-input num"
          inputMode="decimal"
          value={closingCash}
          onChange={(event) => onClosingCashChange(event.target.value)}
          placeholder="0.00"
        />
      </Field>

      {blocked && (
        <div className="alert alert-error" role="alert">
          <Icon name="alert-triangle" size={18} />
          <div>
            <div>{t('pos.shiftClose.blocked', { count: localCount(summaries.length, numerals) })}</div>
            <div>{t('pos.shiftClose.blockedHint')}</div>
          </div>
        </div>
      )}

      {blocked && (
        <ul className="pos-open-invoices-list">
          {summaries.map((summary, index) => (
            <li key={summary.id} className="pos-open-invoices-row">
              <div className="pos-open-invoices-row__main">
                <strong>{t('pos.openInvoices.tab', { number: localCount(index + 1, numerals) })}</strong>
                <span className="section-label">{invoiceSummaryLine(t, summary, numerals)}</span>
                <span className="section-label">
                  {summary.customerName ?? t('pos.openInvoices.noCustomer')}
                </span>
                <strong className="num">
                  {money(summary.totalPiasters)}
                </strong>
              </div>
              {confirmingId === summary.id ? (
                <div className="pos-open-invoices-confirm" role="alertdialog">
                  <span>{t('pos.openInvoices.discardQuestion')}</span>
                  <button
                    type="button"
                    className="btn btn-danger btn-lg"
                    onClick={() => {
                      setConfirmingId(null);
                      onDiscardInvoice(summary.id);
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
                    disabled={busyInvoiceId === summary.id}
                    onClick={() => onCompleteInvoice(summary.id)}
                  >
                    {busyInvoiceId === summary.id ? t('pos.processing') : t('pos.openInvoices.complete')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-lg"
                    disabled={busyInvoiceId === summary.id}
                    onClick={() => setConfirmingId(summary.id)}
                  >
                    {t('pos.openInvoices.discard')}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {error && (
        <div className="alert alert-error" role="alert">
          <Icon name="alert-circle" size={18} />
          <span>{error}</span>
        </div>
      )}
    </Modal>
  );
}
