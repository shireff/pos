import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSharedDispatch, useSharedSelector } from '../../store/hooks';
import {
  approveReturn,
  fetchOrderById,
  fetchPendingReturns,
  processReturn,
  rejectReturn,
  type OrderReturn,
  type RefundMethod,
} from '../../store/salesSlice';
import { canPrint, useSessionPermissions } from '../../permissions/session-permissions';
import { useT, useLocale } from '../../i18n';
import { useTenantDisplayName } from '../../tenant';
import { usePlatform } from '../../platform';
import { useMoney } from '../../money';
import {
  resolvePrintSettings,
  tryBuildReturnReceiptDocument,
  type PrintLocale,
} from '@packages/domain-printing';

/**
 * Returns, in the one place both shells render.
 *
 * Two rights, deliberately separate: taking a return at the counter
 * (sales.return.create) and approving the money back (sales.refund.approve). The
 * screen is built around that split rather than around a tab:
 *
 *  - a return is recorded against a recorded sale, line by line, with a reason
 *    the approver reads before deciding;
 *  - a return that needs approval is printed nowhere. The domain refuses to build
 *    the notice for anything that is not approved, so the paper cannot get ahead
 *    of the decision, and the screen says so in words the cashier can act on.
 */

/** How many units of one order line can still come back. */
export function returnableQuantity(
  orderedQuantity: number,
  returns: readonly Pick<OrderReturn, 'status' | 'lines'>[],
  orderLineId: string,
): number {
  const claimed = returns
    // A rejected return released its quantity; a pending one has not.
    .filter((ret) => ret.status !== 'rejected')
    .reduce(
      (total, ret) =>
        total +
        ret.lines
          .filter((line) => line.originalOrderLineId === orderLineId)
          .reduce((sum, line) => sum + line.quantity, 0),
      0,
    );
  return Math.max(0, orderedQuantity - claimed);
}

const REFUND_METHODS: RefundMethod[] = [
  'cash',
  'card',
  'store_credit',
  'bank_transfer',
  'instapay',
  'customer_credit',
];

export function ReturnsScreen(): React.ReactElement {
  const t = useT();
  const money = useMoney(usePlatform().company?.currencyCode ?? null);
  const platform = usePlatform();
  const { locale } = useLocale();
  const tenantDisplayName = useTenantDisplayName();
  const dispatch = useSharedDispatch();
  const permissions = useSessionPermissions();

  const order = useSharedSelector((state) => state.sales.currentOrder);
  const pending = useSharedSelector((state) => state.sales.pendingReturns);
  const returnsStatus = useSharedSelector((state) => state.sales.returnsStatus);
  const returnsError = useSharedSelector((state) => state.sales.returnsError);
  const lastReturn = useSharedSelector((state) => state.sales.lastReturn);

  const mayTake = permissions.can('sales.return.create');
  const mayApprove = permissions.can('sales.refund.approve');
  // The customer's copy is a document that leaves the shop, so it has its own
  // authority: a cashier who may take a return may not necessarily print for it.
  const mayPrintNotice = canPrint(permissions, 'return', platform.company?.printingEnabled);

  const [tab, setTab] = useState<'take' | 'queue'>(mayTake ? 'take' : 'queue');
  const [orderRef, setOrderRef] = useState('');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('cash');
  const [notice, setNotice] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<OrderReturn | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // The queue is the approver's work, so it is loaded when they can see it.
  useEffect(() => {
    if (mayApprove) void dispatch(fetchPendingReturns());
  }, [dispatch, mayApprove]);

  const loadOrder = async () => {
    const reference = orderRef.trim();
    if (!reference) return;
    setNotice(null);
    setQuantities({});
    const result = await dispatch(fetchOrderById(reference));
    if (fetchOrderById.rejected.match(result)) setNotice(t('returns.notFound'));
  };

  const lines = order?.lines ?? [];
  const returnable = useMemo(
    () =>
      lines.map((line) => ({
        line,
        available: returnableQuantity(line.quantity, order?.returns ?? [], line.id),
      })),
    [lines, order?.returns],
  );

  const chosen = returnable.filter((entry) => (quantities[entry.line.id] ?? 0) > 0);
  const chosenTotalPiasters = chosen.reduce(
    (total, entry) =>
      total +
      Math.round(
        (entry.line.lineTotalPiasters / Math.max(1, entry.line.quantity)) * (quantities[entry.line.id] ?? 0),
      ),
    0,
  );
  const canSubmit =
    mayTake &&
    Boolean(order) &&
    chosen.length > 0 &&
    reason.trim().length >= 5 &&
    returnsStatus !== 'loading' &&
    chosen.every((entry) => (quantities[entry.line.id] ?? 0) <= entry.available);

  const submit = async () => {
    if (!order || !canSubmit) return;
    setNotice(null);
    const result = await dispatch(
      processReturn({
        orderId: order.id,
        reason: reason.trim(),
        refundMethod,
        lines: chosen.map((entry) => ({
          orderLineId: entry.line.id,
          batchId: entry.line.batchId,
          returnQuantity: quantities[entry.line.id] ?? 0,
        })),
      }),
    );
    if (processReturn.fulfilled.match(result)) {
      const autoApproved = result.payload.autoApproved;
      setQuantities({});
      setReason('');
      setNotice(t(autoApproved ? 'returns.approvedResult' : 'returns.pendingResult'));
    }
  };

  const decide = async (ret: OrderReturn, decision: 'approve' | 'reject', why = '') => {
    setNotice(null);
    const result =
      decision === 'approve'
        ? await dispatch(approveReturn({ orderId: ret.originalOrderId, returnId: ret.id }))
        : await dispatch(rejectReturn({ orderId: ret.originalOrderId, returnId: ret.id, reason: why }));
    const fulfilled = decision === 'approve' ? approveReturn.fulfilled.match(result) : rejectReturn.fulfilled.match(result);
    if (fulfilled) {
      setRejecting(null);
      setRejectReason('');
      setNotice(decision === 'approve' ? t('returns.approvedResult') : null);
    }
  };

  /**
   * The customer's copy, and only for a decided return.
   *
   * The domain refuses to build the document for anything not approved, so this
   * cannot print a notice for a refund that has not been agreed; the refusal comes
   * back as a sentence rather than an exception.
   */
  const printNotice = useCallback(
    async (ret: OrderReturn) => {
      if (!mayPrintNotice) return;
      const built = tryBuildReturnReceiptDocument(
        {
          returnId: ret.id,
          originalOrderId: ret.originalOrderId,
          // The printing domain names the pre-decision state 'pending'.
          status: ret.status === 'pending_approval' ? 'pending' : ret.status,
          refundAmountPiasters: ret.refundAmountPiasters,
          refundMethodLabel: t(`pos.${ret.refundMethod}`),
          reason: ret.reason,
          approvedAt: ret.updatedAt,
          lines: ret.lines.map((line) => ({
            name: line.productName ?? line.productVariantId,
            qty: line.quantity,
            refundAmountPiasters: line.refundAmountPiasters,
          })),
        },
        {
          company: { companyName: tenantDisplayName, branchName: order?.branchId ?? 'Branch' },
          locale: locale as PrintLocale,
          numerals: locale === 'ar' ? 'arabic-indic' : 'latin',
          currencyCode: platform.company?.currencyCode ?? '',
          timeZone: 'Africa/Cairo',
        },
      );
      if (!built.ok) {
        setNotice(built.problem.message[locale as PrintLocale]);
        return;
      }
      try {
        await platform.print.print(built.document, resolvePrintSettings('receipt-80mm'));
      } catch {
        // Nothing about the return changes: say the paper failed and let them retry.
        setNotice(t('returns.printFailed'));
      }
    },
    [locale, mayPrintNotice, order?.branchId, t, tenantDisplayName],
  );

  const printLast = lastReturn && lastReturn.status === 'approved' ? lastReturn : null;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('returns.title')}</h1>
          <p className="page-subtitle">{t('returns.reasonHint')}</p>
        </div>
        <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
          {mayTake && (
            <button
              type="button"
              className={`btn btn-sm ${tab === 'take' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setTab('take')}
            >
              {t('returns.take')}
            </button>
          )}
          {mayApprove && (
            <button
              type="button"
              className={`btn btn-sm ${tab === 'queue' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setTab('queue')}
            >
              {t('returns.queue')} ({pending.length})
            </button>
          )}
        </div>
      </div>

      {!mayTake && !mayApprove && <div className="error-banner">{t('returns.noPermissionTake')}</div>}
      {notice && <div className="info-banner">{notice}</div>}
      {returnsError && <div className="error-banner">{returnsError}</div>}

      {tab === 'take' && mayTake && (
        <>
          <div className="card">
            <div className="card-body row" style={{ gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              <input
                className="form-input"
                placeholder={t('returns.orderId')}
                value={orderRef}
                onChange={(event) => setOrderRef(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void loadOrder();
                }}
                style={{ flex: 1, minWidth: 200 }}
              />
              <button type="button" className="btn btn-secondary" onClick={() => void loadOrder()}>
                {t('returns.loadOrder')}
              </button>
            </div>
          </div>

          {order && (
            <div className="card" style={{ marginBlockStart: 'var(--space-3)' }}>
              <div className="card-header">
                <h2 className="card-title">
                  {order.id} · {money(order.grandTotalPiasters)}
                </h2>
              </div>
              <div className="card-body">
                {returnable.map(({ line, available }) => (
                  <div
                    key={line.id}
                    className="row"
                    style={{ justifyContent: 'space-between', gap: 'var(--space-2)', paddingBlock: 'var(--space-2)' }}
                  >
                    <span style={{ flex: 1, minWidth: 120 }}>
                      {line.productName ?? line.productVariantId}
                      <span className="section-label">
                        {' '}
                        · {t('returns.quantity')}: {line.quantity}
                      </span>
                    </span>
                    <span className="section-label">{t('returns.alreadyReturned', { qty: line.quantity - available })}</span>
                    <input
                      className="form-input num"
                      style={{ width: 80 }}
                      inputMode="numeric"
                      max={available}
                      min={0}
                      value={quantities[line.id] ?? ''}
                      disabled={available === 0}
                      onChange={(event) => {
                        const next = Math.max(0, Math.min(available, Number(event.target.value) || 0));
                        setQuantities((current) => ({ ...current, [line.id]: next }));
                      }}
                    />
                  </div>
                ))}

                <div className="row" style={{ gap: 'var(--space-2)', marginBlockStart: 'var(--space-3)', flexWrap: 'wrap' }}>
                  <select
                    className="form-select"
                    value={refundMethod}
                    onChange={(event) => setRefundMethod(event.target.value as RefundMethod)}
                  >
                    {REFUND_METHODS.map((method) => (
                      <option key={method} value={method}>
                        {t(`pos.${method}`)}
                      </option>
                    ))}
                  </select>
                  <span className="num">
                    {t('returns.refundAmount')}: {money(chosenTotalPiasters)}
                  </span>
                </div>

                <div className="field" style={{ marginBlockStart: 'var(--space-3)' }}>
                  <span className="section-label">{t('returns.reason')}</span>
                  <input
                    className="form-input"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder={t('returns.reasonHint')}
                  />
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!canSubmit}
                  onClick={() => void submit()}
                  style={{ marginBlockStart: 'var(--space-3)' }}
                >
                  {t('returns.submit')}
                </button>
                {chosen.length === 0 && <p className="section-label">{t('returns.nothingSelected')}</p>}
              </div>
            </div>
          )}

          {printLast && mayPrintNotice && (
            <div className="card" style={{ marginBlockStart: 'var(--space-3)' }}>
              <div className="card-body row" style={{ justifyContent: 'space-between', gap: 'var(--space-2)' }}>
                <span>
                  {t('returns.status.approved')} · {money(printLast.refundAmountPiasters)}
                </span>
                <button type="button" className="btn btn-secondary" onClick={() => void printNotice(printLast)}>
                  {t('returns.printNotice')}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'queue' && mayApprove && (
        <>
          <div className="row" style={{ justifyContent: 'flex-end', marginBlockEnd: 'var(--space-2)' }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void dispatch(fetchPendingReturns())}
              disabled={returnsStatus === 'loading'}
            >
              {t('returns.refresh')}
            </button>
          </div>

          {pending.length === 0 && returnsStatus !== 'loading' && (
            <div className="empty-state">
              <p className="empty-state-title">{t('returns.empty')}</p>
            </div>
          )}

          {pending.map((ret) => (
            <div className="card" key={ret.id} style={{ marginBlockEnd: 'var(--space-3)' }}>
              <div className="card-body">
                <div className="row" style={{ justifyContent: 'space-between', gap: 'var(--space-2)' }}>
                  <div>
                    <strong>{ret.originalOrderId}</strong>
                    <p className="page-subtitle" style={{ marginBlockStart: 'var(--space-1)' }}>
                      {ret.reason}
                    </p>
                    <p className="section-label">
                      {t('returns.recordedBy')}: {ret.returnedByUserId} · {t(`pos.${ret.refundMethod}`)}
                    </p>
                  </div>
                  <span className="num">{money(ret.refundAmountPiasters)}</span>
                </div>

                <ul className="list" style={{ marginBlock: 'var(--space-2)' }}>
                  {ret.lines.map((line) => (
                    <li key={line.id} className="row" style={{ justifyContent: 'space-between' }}>
                      <span>
                        {line.productName ?? line.productVariantId} × {line.quantity}
                      </span>
                      <span className="num">{money(line.refundAmountPiasters)}</span>
                    </li>
                  ))}
                </ul>

                <div className="row" style={{ gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setRejecting(ret);
                      setRejectReason('');
                    }}
                  >
                    {t('returns.reject')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={returnsStatus === 'loading'}
                    onClick={() => void decide(ret, 'approve')}
                  >
                    {t('returns.approve')}
                  </button>
                </div>

                {rejecting?.id === ret.id && (
                  <div className="row" style={{ gap: 'var(--space-2)', marginBlockStart: 'var(--space-2)' }}>
                    <input
                      className="form-input"
                      placeholder={t('returns.rejectReason')}
                      value={rejectReason}
                      onChange={(event) => setRejectReason(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => void decide(ret, 'reject', rejectReason.trim())}
                    >
                      {t('returns.reject')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
