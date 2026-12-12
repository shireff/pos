import { useEffect, useState } from 'react';
import { useSharedDispatch, useSharedSelector } from '../../store/hooks';
import {
  applySupplierCreditNote,
  clearSupplierDetail,
  deleteSupplier,
  fetchSupplierById,
  fetchSupplierPerformance,
  recordSupplierPayment,
  restoreSupplier,
  updateSupplier,
  type SupplierInput,
} from '../../store/suppliersSlice';
import { useSessionPermissions } from '../../permissions/session-permissions';
import { useT } from '../../i18n';
import { Field, Modal, useToast } from '../../components/ui';

/**
 * One supplier, in the one place both shells render.
 *
 * The cash supplier shows no edit and no delete control: it is the supplier every
 * purchase falls back to, and the server refuses both. What the screen adds is the
 * reason, in the shop's own language, so nobody goes looking for the button.
 */
type TabKey = 'overview' | 'ledger' | 'price-history' | 'performance';

const TABS: TabKey[] = ['overview', 'ledger', 'price-history', 'performance'];

export interface SupplierProfilePageProps {
  supplierId: string;
  onBack: () => void;
  /** Told when the supplier changed, so the list behind this screen can re-read it. */
  onChanged?: () => void;
}

export function SupplierProfilePage({
  supplierId,
  onBack,
  onChanged,
}: SupplierProfilePageProps): React.ReactElement {
  const dispatch = useSharedDispatch();
  const detail = useSharedSelector((state) => state.suppliers.selectedSupplier);
  const detailStatus = useSharedSelector((state) => state.suppliers.detailStatus);
  const performance = useSharedSelector((state) => state.suppliers.performance);
  const companyId = useSharedSelector((state) => state.auth.user?.companyId ?? '');
  const permissions = useSessionPermissions();
  const canManage = permissions.can('purchasing.supplier.manage');
  const t = useT();
  const { push } = useToast();

  const [tab, setTab] = useState<TabKey>('overview');
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [creditAmount, setCreditAmount] = useState('');
  const [creditReason, setCreditReason] = useState('');
  const [form, setForm] = useState<SupplierInput>({
    name: { ar: '' },
    phone: '',
    paymentTermsDays: 0,
  });

  useEffect(() => {
    if (!companyId) return;
    void dispatch(fetchSupplierById({ supplierId, companyId }));
    void dispatch(fetchSupplierPerformance({ supplierId, companyId }));
    return () => {
      dispatch(clearSupplierDetail());
    };
  }, [dispatch, supplierId, companyId]);

  if (detailStatus === 'loading' && !detail) {
    return <div className="loading">{t('suppliers.loadingProfile')}</div>;
  }

  if (!detail) {
    return (
      <div className="empty-state">
        <p className="empty-state-title">{t('suppliers.supplierNotFound')}</p>
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          {t('suppliers.backToList')}
        </button>
      </div>
    );
  }

  const openEdit = () => {
    setForm({
      name: { ar: detail.name.ar, en: detail.name.en ?? '' },
      phone: detail.phone,
      email: detail.email ?? '',
      address: detail.address ?? '',
      taxId: detail.taxId ?? '',
      paymentTermsDays: detail.paymentTermsDays,
      currency: detail.currency,
    });
    setEditOpen(true);
  };

  const submitEdit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      await dispatch(
        updateSupplier({
          supplierId,
          companyId,
          updates: {
            ...form,
            name: { ar: form.name.ar.trim(), en: form.name.en?.trim() || undefined },
            email: form.email?.trim() || null,
            address: form.address?.trim() || null,
            taxId: form.taxId?.trim() || null,
          },
        }),
      ).unwrap();
      push({ type: 'success', msg: t('suppliers.supplierUpdated') });
      setEditOpen(false);
      onChanged?.();
    } catch (err) {
      push({ type: 'error', msg: String(err) });
    }
  };

  const confirmDelete = async () => {
    try {
      const result = await dispatch(deleteSupplier({ supplierId, companyId })).unwrap();
      push({
        type: 'success',
        msg:
          result.outcome === 'archived'
            ? t('suppliers.supplierArchived')
            : t('suppliers.supplierDeleted'),
      });
      setDeleteOpen(false);
      onChanged?.();
      if (result.outcome === 'deleted') onBack();
    } catch (err) {
      push({ type: 'error', msg: String(err) });
    }
  };

  const restore = async () => {
    try {
      await dispatch(restoreSupplier({ supplierId, companyId })).unwrap();
      push({ type: 'success', msg: t('suppliers.supplierRestored') });
      onChanged?.();
    } catch (err) {
      push({ type: 'error', msg: String(err) });
    }
  };

  const submitPayment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!paymentAmount) return;
    try {
      await dispatch(
        recordSupplierPayment({
          supplierId,
          companyId,
          amountPiasters: Number(paymentAmount),
          paymentMethod,
        }),
      ).unwrap();
      setPaymentAmount('');
      setPaymentOpen(false);
      push({ type: 'success', msg: t('suppliers.paymentsRecorded') });
    } catch (err) {
      push({ type: 'error', msg: String(err) });
    }
  };

  const submitCreditNote = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!creditAmount || !creditReason.trim()) return;
    try {
      await dispatch(
        applySupplierCreditNote({
          supplierId,
          companyId,
          amountPiasters: Number(creditAmount),
          reason: creditReason.trim(),
        }),
      ).unwrap();
      setCreditAmount('');
      setCreditReason('');
      push({ type: 'success', msg: t('suppliers.creditNoteApplied') });
    } catch (err) {
      push({ type: 'error', msg: String(err) });
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
              {t('suppliers.backToList')}
            </button>
            <h1 className="page-title">{detail.name.ar}</h1>
            {detail.isCash && (
              <span className="badge">{t('suppliers.cashSupplier')}</span>
            )}
            {detail.isArchived && <span className="badge">{t('suppliers.archived')}</span>}
          </div>
          <p className="page-subtitle">
            {detail.phone || t('common.none')} · {detail.email ?? t('common.noEmail')} · {detail.currency}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
          {!detail.isCash && !detail.isArchived && (
            <button type="button" className="btn btn-primary" onClick={() => setPaymentOpen(true)}>
              {t('suppliers.recordPayment')}
            </button>
          )}
          {canManage && !detail.isCash && !detail.isArchived && (
            <button type="button" className="btn btn-secondary" onClick={openEdit}>
              {t('common.edit')}
            </button>
          )}
          {canManage && !detail.isCash && !detail.isArchived && (
            <button type="button" className="btn btn-ghost" onClick={() => setDeleteOpen(true)}>
              {t('common.delete')}
            </button>
          )}
          {canManage && detail.isArchived && (
            <button type="button" className="btn btn-secondary" onClick={() => void restore()}>
              {t('suppliers.restore')}
            </button>
          )}
        </div>
      </div>

      {detail.isCash && (
        <div className="info-banner">{t('suppliers.cashSupplierNotice')}</div>
      )}

      <div className="tab-bar">
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            className={`tab-btn${tab === key ? ' active' : ''}`}
            onClick={() => setTab(key)}
          >
            {t(`suppliers.${key}`)}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="card" style={{ marginBlockStart: 'var(--space-3)' }}>
          <h2 className="card-title">{t('suppliers.overview')}</h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: 'var(--space-3)',
              marginBlockStart: 'var(--space-3)',
            }}
          >
            <div>
              <div className="section-label">{t('suppliers.paymentTerms')}</div>
              <div style={{ fontWeight: 600 }}>{detail.paymentTermsDays} {t('suppliers.days')}</div>
            </div>
            <div>
              <div className="section-label">{t('suppliers.taxId')}</div>
              <div style={{ fontWeight: 600 }}>{detail.taxId ?? t('common.none')}</div>
            </div>
            <div>
              <div className="section-label">{t('common.status')}</div>
              <div style={{ fontWeight: 600 }}>
                {detail.isArchived
                  ? t('suppliers.archived')
                  : detail.isActive
                    ? t('common.active')
                    : t('common.inactive')}
              </div>
            </div>
            {performance && (
              <div>
                <div className="section-label">{t('suppliers.onTimeRate')}</div>
                <div style={{ fontWeight: 600 }}>
                  {(performance.onTimeDeliveryRate.rate * 100).toFixed(1)}%
                </div>
              </div>
            )}
          </div>
          {detail.address && (
            <div style={{ marginBlockStart: 'var(--space-3)' }}>
              <div className="section-label">{t('common.address')}</div>
              <div>{detail.address}</div>
            </div>
          )}
        </div>
      )}

      {tab === 'ledger' && (
        <div className="card" style={{ marginBlockStart: 'var(--space-3)' }}>
          <h2 className="card-title">{t('suppliers.ledger')}</h2>
          {detail.recentLedgerEntries.length === 0 ? (
            <p className="section-label">{t('suppliers.noLedger')}</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t('suppliers.eventType')}</th>
                  <th className="table-numeric">{t('suppliers.amount')}</th>
                  <th>{t('suppliers.notes')}</th>
                </tr>
              </thead>
              <tbody>
                {detail.recentLedgerEntries.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.eventType}</td>
                    <td className="table-numeric">{entry.amountPiasters.toLocaleString()}</td>
                    <td>{entry.notes ?? t('common.none')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {canManage && !detail.isCash && !detail.isArchived && (
            <form onSubmit={submitCreditNote} style={{ display: 'flex', gap: 'var(--space-2)', marginBlockStart: 'var(--space-3)' }}>
              <input
                className="form-input"
                value={creditAmount}
                onChange={(event) => setCreditAmount(event.target.value)}
                placeholder={t('suppliers.amountPiasters')}
                aria-label={t('suppliers.amountPiasters')}
              />
              <input
                className="form-input"
                value={creditReason}
                onChange={(event) => setCreditReason(event.target.value)}
                placeholder={t('suppliers.reason')}
                aria-label={t('suppliers.reason')}
              />
              <button type="submit" className="btn btn-secondary">{t('suppliers.creditNote')}</button>
            </form>
          )}
        </div>
      )}

      {tab === 'price-history' && (
        <div className="card" style={{ marginBlockStart: 'var(--space-3)' }}>
          <h2 className="card-title">{t('suppliers.priceHistory')}</h2>
          {detail.recentPriceHistory.length === 0 ? (
            <p className="section-label">{t('suppliers.noPriceHistory')}</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t('suppliers.product')}</th>
                  <th className="table-numeric">{t('suppliers.unitPrice')}</th>
                  <th>{t('suppliers.effectiveDate')}</th>
                </tr>
              </thead>
              <tbody>
                {detail.recentPriceHistory.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.productId}</td>
                    <td className="table-numeric">{entry.unitPricePiasters.toLocaleString()}</td>
                    <td>{entry.effectiveDate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'performance' && (
        <div className="card" style={{ marginBlockStart: 'var(--space-3)' }}>
          <h2 className="card-title">{t('suppliers.performance')}</h2>
          {!performance ? (
            <p className="section-label">{t('suppliers.loadingPerformance')}</p>
          ) : (
            <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
              <div>
                <span className="section-label">{t('suppliers.onTimeDelivery')}: </span>
                {(performance.onTimeDeliveryRate.rate * 100).toFixed(1)}%
              </div>
              <div>
                <span className="section-label">{t('suppliers.priceVariance')}: </span>
                {performance.priceVariance}
              </div>
              <p>{performance.narrative}</p>
            </div>
          )}
        </div>
      )}

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title={t('suppliers.editSupplier')}>
        <form onSubmit={submitEdit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <Field label={t('suppliers.nameAr')} required htmlFor="profile-name-ar">
            <input
              id="profile-name-ar"
              className="form-input"
              value={form.name.ar}
              onChange={(event) => setForm({ ...form, name: { ...form.name, ar: event.target.value } })}
              required
            />
          </Field>
          <Field label={t('suppliers.nameEn')} htmlFor="profile-name-en">
            <input
              id="profile-name-en"
              className="form-input"
              value={form.name.en ?? ''}
              onChange={(event) => setForm({ ...form, name: { ...form.name, en: event.target.value } })}
            />
          </Field>
          <Field label={t('common.phone')} required htmlFor="profile-phone">
            <input
              id="profile-phone"
              className="form-input"
              value={form.phone}
              onChange={(event) => setForm({ ...form, phone: event.target.value })}
              required
            />
          </Field>
          <Field label={t('common.email')} htmlFor="profile-email">
            <input
              id="profile-email"
              className="form-input"
              value={form.email ?? ''}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
            />
          </Field>
          <Field label={t('suppliers.taxId')} htmlFor="profile-tax-id">
            <input
              id="profile-tax-id"
              className="form-input"
              value={form.taxId ?? ''}
              onChange={(event) => setForm({ ...form, taxId: event.target.value })}
            />
          </Field>
          <Field label={t('common.address')} htmlFor="profile-address">
            <input
              id="profile-address"
              className="form-input"
              value={form.address ?? ''}
              onChange={(event) => setForm({ ...form, address: event.target.value })}
            />
          </Field>
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <button type="submit" className="btn btn-primary">{t('common.save')}</button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditOpen(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={t('suppliers.deleteSupplier')}
        footer={
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <button type="button" className="btn btn-danger" onClick={() => void confirmDelete()}>
              {t('suppliers.deleteConfirm')}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteOpen(false)}>
              {t('common.cancel')}
            </button>
          </div>
        }
      >
        <p>{t('suppliers.deleteExplanation', { name: detail.name.ar })}</p>
      </Modal>

      <Modal open={paymentOpen} onClose={() => setPaymentOpen(false)} title={t('suppliers.recordPayment')}>
        <form onSubmit={submitPayment} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <Field label={t('suppliers.amountPiasters')} required htmlFor="payment-amount">
            <input
              id="payment-amount"
              className="form-input"
              value={paymentAmount}
              onChange={(event) => setPaymentAmount(event.target.value)}
              required
            />
          </Field>
          <Field label={t('suppliers.paymentMethod')} htmlFor="payment-method">
            <input
              id="payment-method"
              className="form-input"
              value={paymentMethod}
              onChange={(event) => setPaymentMethod(event.target.value)}
            />
          </Field>
          <button type="submit" className="btn btn-primary">{t('common.save')}</button>
        </form>
      </Modal>
    </div>
  );
}
