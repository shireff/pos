import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useT } from '../../i18n';
import {
  accountingApi,
  type CashBook,
  type ChartView,
  type ExpenseReport,
  type TrialBalance,
  type Voucher,
  type VoucherKind,
} from './api';
import {
  balanceColumns,
  categoryChips,
  describeVoucher,
  drawerState,
  formatPiasters,
  parseAmountToPiasters,
} from './view';

/**
 * The shop's books, in one screen, in the words the shop uses.
 *
 * Three tabs and one action each: write a voucher, read the vouchers, read the
 * reports. Nothing on the voucher form is accounting vocabulary: the person who
 * rings up a sale at nine in the morning is the same person who hands a supplier
 * sixty pounds at noon, and they should not have to learn what a debit is to do
 * it. مدين and دائن appear once, as the column headings of the trial balance,
 * which is a report for the owner and the accountant.
 *
 * The receipt and payment buttons are the size of a thumb, because this screen is
 * used on a tablet at the counter with the customer waiting.
 */
export interface AccountingPageProps {
  /** The branch this install belongs to. Its drawer is the one the cash book shows. */
  branchId?: string;
  /** Handed the voucher when the print button is pressed. Defaults to the browser's print. */
  onPrintVoucher?: (voucher: Voucher) => void;
}

type Tab = 'new' | 'vouchers' | 'reports';

function monthPeriod(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  return { from: from.toISOString(), to: now.toISOString() };
}

export function AccountingPage({ branchId: givenBranchId = '', onPrintVoucher }: AccountingPageProps): React.ReactElement {
  const t = useT();
  const [tab, setTab] = useState<Tab>('new');
  const [chart, setChart] = useState<ChartView | null>(null);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [kind, setKind] = useState<VoucherKind>('payment');
  const [amount, setAmount] = useState('');
  const [partyName, setPartyName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [contraAccountId, setContraAccountId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [posted, setPosted] = useState<Voucher | null>(null);
  const [trial, setTrial] = useState<TrialBalance | null>(null);
  const [cash, setCash] = useState<CashBook | null>(null);
  const [expenses, setExpenses] = useState<ExpenseReport | null>(null);

  const chips = useMemo(() => categoryChips(chart?.categories ?? []), [chart]);

  const load = useCallback(async () => {
    try {
      const view = await accountingApi.getChart();
      setChart(view);
      setVouchers(await accountingApi.listVouchers(givenBranchId || undefined));
    } catch {
      setError(t('accounting.loadFailed'));
    }
  }, [givenBranchId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadReports = useCallback(async () => {
    const period = monthPeriod();
    try {
      const [balance, book, spend] = await Promise.all([
        accountingApi.trialBalance(period.from, period.to),
        accountingApi.cashBook(period.from, period.to, givenBranchId || undefined),
        accountingApi.expenses(period.from, period.to),
      ]);
      setTrial(balance);
      setCash(book);
      setExpenses(spend);
    } catch {
      setError(t('accounting.loadFailed'));
    }
  }, [givenBranchId, t]);

  const seed = useCallback(async () => {
    setBusy('seed');
    setError(null);
    try {
      await accountingApi.seedChart(givenBranchId || 'main');
      await load();
    } catch {
      setError(t('accounting.loadFailed'));
    } finally {
      setBusy(null);
    }
  }, [givenBranchId, load, t]);

  const submit = useCallback(async () => {
    const piasters = parseAmountToPiasters(amount);
    if (piasters === null || piasters <= 0) {
      setError(t('accounting.amountRequired'));
      return;
    }
    if (partyName.trim() === '') {
      setError(t('accounting.partyRequired'));
      return;
    }
    if (givenBranchId === '') {
      setError(t('accounting.branchRequired'));
      return;
    }
    setBusy('post');
    setError(null);
    try {
      const result = await accountingApi.issueVoucher(kind, {
        branchId: givenBranchId,
        amountPiasters: piasters,
        partyName: partyName.trim(),
        description: description.trim() || t('accounting.noDescription'),
        expenseCategoryId: kind === 'payment' ? categoryId : null,
        contraAccountId: kind === 'receipt' ? contraAccountId : null,
      });
      setPosted(result.voucher);
      setAmount('');
      setPartyName('');
      setDescription('');
      setCategoryId(null);
      setContraAccountId(null);
      setVouchers(await accountingApi.listVouchers(givenBranchId));
    } catch {
      setError(t('accounting.postFailed'));
    } finally {
      setBusy(null);
    }
  }, [amount, categoryId, contraAccountId, description, givenBranchId, kind, partyName, t]);

  const print = useCallback(
    (voucher: Voucher) => {
      if (onPrintVoucher) onPrintVoucher(voucher);
      else window.print();
    },
    [onPrintVoucher],
  );

  if (chart && !chart.seeded) {
    return (
      <div className="page">
        <header className="page-header">
          <div>
            <h1 className="page-title">{t('accounting.title')}</h1>
            <p className="page-subtitle">{t('accounting.seedSubtitle')}</p>
          </div>
        </header>
        <section className="card">
          <div className="card-body">
            <p>{t('accounting.seedExplain')}</p>
            <button
              type="button"
              className="btn btn-primary btn-lg btn-block"
              onClick={() => void seed()}
              disabled={busy === 'seed'}
            >
              {t('accounting.seedAction')}
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1 className="page-title">{t('accounting.title')}</h1>
          <p className="page-subtitle">{t('accounting.subtitle')}</p>
        </div>
      </header>

      <nav className="page-actions" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'new'}
          className={`btn btn-lg ${tab === 'new' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setTab('new')}
        >
          {t('accounting.tab.new')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'vouchers'}
          className={`btn btn-lg ${tab === 'vouchers' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setTab('vouchers')}
        >
          {t('accounting.tab.vouchers')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'reports'}
          className={`btn btn-lg ${tab === 'reports' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => {
            setTab('reports');
            void loadReports();
          }}
        >
          {t('accounting.tab.reports')}
        </button>
      </nav>

      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      {tab === 'new' ? (
        <>
          {posted ? (
            <section className="card">
              <div className="card-header">
                <h2 className="card-title">{t('accounting.posted')}</h2>
              </div>
              <div className="card-body">
                <p className="alert alert-success">{describeVoucher(posted)}</p>
                <button type="button" className="btn btn-secondary btn-lg" onClick={() => print(posted)}>
                  {t('accounting.print')}
                </button>
                <button type="button" className="btn btn-ghost btn-lg" onClick={() => setPosted(null)}>
                  {t('accounting.another')}
                </button>
              </div>
            </section>
          ) : null}

          <section className="card">
            <div className="card-body">
              <div className="form-grid">
                <button
                  type="button"
                  className={`btn btn-lg btn-block ${kind === 'receipt' ? 'btn-success' : 'btn-secondary'}`}
                  onClick={() => setKind('receipt')}
                >
                  <span>{t('accounting.receipt')}</span>
                  <span style={{ display: 'block', fontSize: '0.8em', fontWeight: 400, opacity: 0.9, color: 'inherit' }}>
                    {t('accounting.receiptHint')}
                  </span>
                </button>
                <button
                  type="button"
                  className={`btn btn-lg btn-block ${kind === 'payment' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setKind('payment')}
                >
                  <span>{t('accounting.payment')}</span>
                  <span style={{ display: 'block', fontSize: '0.8em', fontWeight: 400, opacity: 0.9, color: 'inherit' }}>
                    {t('accounting.paymentHint')}
                  </span>
                </button>
              </div>

              <div className="form-row">
                <label htmlFor="voucher-amount">{t('accounting.amount')}</label>
                <input
                  id="voucher-amount"
                  className="input"
                  inputMode="decimal"
                  placeholder={t('accounting.amountHint')}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              </div>

              <div className="form-row">
                <label htmlFor="voucher-party">{t('accounting.party')}</label>
                <input
                  id="voucher-party"
                  className="input"
                  placeholder={t('accounting.partyHint')}
                  value={partyName}
                  onChange={(event) => setPartyName(event.target.value)}
                />
              </div>

              {kind === 'payment' ? (
                <div className="form-row">
                  <span>{t('accounting.category')}</span>
                  <div className="page-actions">
                    {chips.map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        className={`btn btn-lg ${categoryId === chip.id ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => setCategoryId(chip.id)}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="form-row">
                  <label htmlFor="voucher-from">{t('accounting.from')}</label>
                  <select
                    id="voucher-from"
                    className="input"
                    value={contraAccountId ?? ''}
                    onChange={(event) => setContraAccountId(event.target.value || null)}
                  >
                    <option value="">{t('accounting.fromHint')}</option>
                    {(chart?.accounts ?? [])
                      .filter((account) =>
                        ['receivable', 'revenue_other', 'capital', 'owner_drawings'].includes(
                          account.role ?? '',
                        ),
                      )
                      .map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div className="form-row">
                <label htmlFor="voucher-description">{t('accounting.description')}</label>
                <input
                  id="voucher-description"
                  className="input"
                  placeholder={t('accounting.descriptionHint')}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </div>

              <button
                type="button"
                className="btn btn-primary btn-lg btn-block"
                onClick={() => void submit()}
                disabled={busy === 'post'}
              >
                {kind === 'receipt' ? t('accounting.submitReceipt') : t('accounting.submitPayment')}
              </button>
            </div>
          </section>
        </>
      ) : null}

      {tab === 'vouchers' ? (
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">{t('accounting.tab.vouchers')}</h2>
          </div>
          <div className="card-body">
            {vouchers.length === 0 ? (
              <p className="form-hint">{t('accounting.noVouchers')}</p>
            ) : (
              <ul className="list">
                {vouchers.map((voucher) => (
                  <li key={voucher.id} className="list__item">
                    <span>{describeVoucher(voucher)}</span>
                    {voucher.status === 'reversed' ? (
                      <span className="badge badge-danger">{t('accounting.reversed')}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : null}

      {tab === 'reports' ? (
        <>
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">{t('accounting.cashBook')}</h2>
            </div>
            <div className="card-body">
              {cash ? (
                <>
                  <p>
                    {t('accounting.opening')}: {formatPiasters(cash.openingPiasters)} |{' '}
                    {t('accounting.totalIn')}: {formatPiasters(cash.totalInPiasters)} |{' '}
                    {t('accounting.totalOut')}: {formatPiasters(cash.totalOutPiasters)}
                  </p>
                  <p
                    className={`alert ${
                      drawerState(cash.closingPiasters) === 'short' ? 'alert-error' : 'alert-info'
                    }`}
                  >
                    {t('accounting.closing')}: {formatPiasters(cash.closingPiasters)}
                    {drawerState(cash.closingPiasters) === 'short' ? ` - ${t('accounting.short')}` : ''}
                  </p>
                </>
              ) : (
                <p className="form-hint">{t('accounting.loading')}</p>
              )}
            </div>
          </section>
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">{t('accounting.trialBalance')}</h2>
            </div>
            <div className="card-body">
              {trial ? (
                <>
                  <p className={`alert ${trial.balanced ? 'alert-success' : 'alert-error'}`}>
                    {trial.balanced ? t('accounting.balanced') : t('accounting.notBalanced')}
                  </p>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>{t('accounting.account')}</th>
                        <th>{t('accounting.debit')}</th>
                        <th>{t('accounting.credit')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trial.rows.map((row) => {
                        const columns = balanceColumns(row);
                        return (
                          <tr key={row.accountId}>
                            <td>
                              {row.code} {row.name}
                            </td>
                            <td>{columns.debit}</td>
                            <td>{columns.credit}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </>
              ) : (
                <p className="form-hint">{t('accounting.loading')}</p>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">{t('accounting.expenses')}</h2>
            </div>
            <div className="card-body">
              {expenses ? (
                <>
                  <p>
                    {t('accounting.expenses')}: {formatPiasters(expenses.totalExpensePiasters)} |{' '}
                    {t('accounting.advances')}: {formatPiasters(expenses.totalAdvancePiasters)}
                  </p>
                  <ul className="list">
                    {expenses.rows.map((row) => (
                      <li key={row.accountId} className="list__item">
                        <span>{row.categoryName ?? row.name}</span>
                        <span>{formatPiasters(row.netPiasters)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="form-hint">{t('accounting.loading')}</p>
              )}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
