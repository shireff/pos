import { useEffect, useState } from 'react';
import { useSharedDispatch, useSharedSelector } from '../../store/hooks';
import {
  createSupplier,
  deleteSupplier,
  fetchSuppliers,
  restoreSupplier,
  updateSupplier,
  type Supplier,
  type SupplierInput,
} from '../../store/suppliersSlice';
import { useSessionPermissions } from '../../permissions/session-permissions';
import { useT } from '../../i18n';
import { Field, Modal, useToast } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { SupplierProfilePage } from './SupplierProfilePage';

/**
 * The supplier list, in the one place both shells render.
 *
 * Three rules the screen has to show rather than describe:
 *
 *  - the cash supplier is the one a purchase falls back to, so it carries a lock
 *    and no edit or delete control at all. The server refuses it anyway; a button
 *    that is offered and then refused teaches the shopkeeper nothing.
 *  - deleting a supplier a purchase already names archives it. The confirmation
 *    says so in those words before the button is pressed, and the row then reads
 *    as archived with a way back.
 *  - adding or deleting a supplier is `purchasing.supplier.manage`. Without it the
 *    screen still reads the list and offers nothing that would be refused.
 */
const EMPTY_FORM: SupplierInput = {
  name: { ar: '', en: '' },
  phone: '',
  email: '',
  address: '',
  taxId: '',
  paymentTermsDays: 0,
};

export function SupplierListPage(): React.ReactElement {
  const dispatch = useSharedDispatch();
  const { suppliers, status, error } = useSharedSelector((state) => state.suppliers);
  const companyId = useSharedSelector((state) => state.auth.user?.companyId ?? '');
  const permissions = useSessionPermissions();
  const canManage = permissions.can('purchasing.supplier.manage');
  const t = useT();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [deleting, setDeleting] = useState<Supplier | null>(null);
  const [form, setForm] = useState<SupplierInput>(EMPTY_FORM);

  useEffect(() => {
    if (!companyId) return;
    void dispatch(fetchSuppliers({ companyId, includeArchived: showArchived }));
  }, [dispatch, companyId, showArchived]);

  const filtered = suppliers.filter((supplier) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      supplier.name.ar.toLowerCase().includes(q) ||
      (supplier.name.en ?? '').toLowerCase().includes(q) ||
      supplier.phone.includes(q)
    );
  });

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEdit = (supplier: Supplier) => {
    setEditing(supplier);
    setForm({
      name: { ar: supplier.name.ar, en: supplier.name.en ?? '' },
      phone: supplier.phone,
      email: supplier.email ?? '',
      address: supplier.address ?? '',
      taxId: supplier.taxId ?? '',
      paymentTermsDays: supplier.paymentTermsDays,
      currency: supplier.currency,
    });
    setFormOpen(true);
  };

  const submitForm = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input: SupplierInput = {
      ...form,
      name: { ar: form.name.ar.trim(), en: form.name.en?.trim() || undefined },
      email: form.email?.trim() || null,
      address: form.address?.trim() || null,
      taxId: form.taxId?.trim() || null,
      paymentTermsDays: Number(form.paymentTermsDays ?? 0),
    };
    try {
      if (editing) {
        await dispatch(updateSupplier({ supplierId: editing.id, updates: input, companyId })).unwrap();
        push({ type: 'success', msg: t('suppliers.supplierUpdated') });
      } else {
        await dispatch(createSupplier({ ...input, companyId })).unwrap();
        push({ type: 'success', msg: t('suppliers.supplierCreated') });
      }
      setFormOpen(false);
    } catch (err) {
      push({ type: 'error', msg: String(err) });
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      const result = await dispatch(deleteSupplier({ supplierId: deleting.id, companyId })).unwrap();
      push({
        type: 'success',
        msg:
          result.outcome === 'archived'
            ? t('suppliers.supplierArchived')
            : t('suppliers.supplierDeleted'),
      });
      setDeleting(null);
    } catch (err) {
      push({ type: 'error', msg: String(err) });
    }
  };

  const restore = async (supplier: Supplier) => {
    try {
      await dispatch(restoreSupplier({ supplierId: supplier.id, companyId })).unwrap();
      push({ type: 'success', msg: t('suppliers.supplierRestored') });
    } catch (err) {
      push({ type: 'error', msg: String(err) });
    }
  };

  if (selectedId) {
    return (
      <SupplierProfilePage
        supplierId={selectedId}
        onBack={() => setSelectedId(null)}
        onChanged={() => {
          if (companyId) void dispatch(fetchSuppliers({ companyId, includeArchived: showArchived }));
        }}
      />
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('suppliers.title')}</h1>
          <p className="page-subtitle">{t('suppliers.manageProfiles')}</p>
        </div>
        {canManage && (
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            {t('suppliers.addSupplier')}
          </button>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          className="form-input"
          style={{ maxWidth: 280 }}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('suppliers.searchByNamePhone')}
          aria-label={t('suppliers.searchByNamePhone')}
        />
        <label style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(event) => setShowArchived(event.target.checked)}
          />
          {t('suppliers.showArchived')}
        </label>
      </div>

      {status === 'loading' && suppliers.length === 0 ? (
        <div className="loading">{t('suppliers.loadingSuppliers')}</div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state-title">{t('suppliers.noSuppliersFound')}</p>
          <p>{t('suppliers.tryDifferentFilter')}</p>
        </div>
      ) : (
        <div className="table-container" style={{ marginBlockStart: 'var(--space-3)' }}>
          <table className="table">
            <thead>
              <tr>
                <th>{t('common.name')}</th>
                <th>{t('common.phone')}</th>
                <th>{t('suppliers.taxId')}</th>
                <th>{t('common.status')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((supplier) => (
                <tr key={supplier.id} data-testid={`supplier-row-${supplier.id}`}>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setSelectedId(supplier.id)}
                    >
                      {supplier.name.ar}
                      {supplier.name.en ? ` (${supplier.name.en})` : ''}
                    </button>
                    {supplier.isCash && (
                      <span className="badge" style={{ marginInlineStart: 'var(--space-2)' }}>
                        <Icon name="lock" size={12} /> {t('suppliers.cashSupplier')}
                      </span>
                    )}
                  </td>
                  <td style={{ color: 'var(--color-text-secondary)' }}>
                    {supplier.phone || t('common.none')}
                  </td>
                  <td>{supplier.taxId ?? t('common.none')}</td>
                  <td>
                    {supplier.isArchived
                      ? t('suppliers.archived')
                      : supplier.isActive
                        ? t('common.active')
                        : t('common.inactive')}
                  </td>
                  <td>
                    {supplier.isCash ? (
                      // The cash supplier is not the shop's record to change. The
                      // server refuses it too; this is why the button is not here.
                      <span className="section-label">{t('suppliers.cashSupplierLocked')}</span>
                    ) : supplier.isArchived ? (
                      canManage && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void restore(supplier)}
                        >
                          {t('suppliers.restore')}
                        </button>
                      )
                    ) : (
                      canManage && (
                        <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openEdit(supplier)}
                          >
                            {t('common.edit')}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setDeleting(supplier)}
                          >
                            {t('common.delete')}
                          </button>
                        </div>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? t('suppliers.editSupplier') : t('suppliers.addSupplier')}
      >
        <form onSubmit={submitForm} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <Field label={t('suppliers.nameAr')} required htmlFor="supplier-name-ar">
            <input
              id="supplier-name-ar"
              className="form-input"
              value={form.name.ar}
              onChange={(event) => setForm({ ...form, name: { ...form.name, ar: event.target.value } })}
              required
            />
          </Field>
          <Field label={t('suppliers.nameEn')} htmlFor="supplier-name-en">
            <input
              id="supplier-name-en"
              className="form-input"
              value={form.name.en ?? ''}
              onChange={(event) => setForm({ ...form, name: { ...form.name, en: event.target.value } })}
            />
          </Field>
          <Field label={t('common.phone')} required htmlFor="supplier-phone">
            <input
              id="supplier-phone"
              className="form-input"
              value={form.phone}
              onChange={(event) => setForm({ ...form, phone: event.target.value })}
              required
            />
          </Field>
          <Field label={t('common.email')} htmlFor="supplier-email">
            <input
              id="supplier-email"
              className="form-input"
              value={form.email ?? ''}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
            />
          </Field>
          <Field label={t('suppliers.taxId')} htmlFor="supplier-tax-id">
            <input
              id="supplier-tax-id"
              className="form-input"
              value={form.taxId ?? ''}
              onChange={(event) => setForm({ ...form, taxId: event.target.value })}
            />
          </Field>
          <Field label={t('common.address')} htmlFor="supplier-address">
            <input
              id="supplier-address"
              className="form-input"
              value={form.address ?? ''}
              onChange={(event) => setForm({ ...form, address: event.target.value })}
            />
          </Field>
          <Field label={t('suppliers.paymentTerms')} htmlFor="supplier-terms">
            <input
              id="supplier-terms"
              type="number"
              min={0}
              className="form-input"
              value={form.paymentTermsDays ?? 0}
              onChange={(event) => setForm({ ...form, paymentTermsDays: Number(event.target.value) })}
            />
          </Field>
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <button type="submit" className="btn btn-primary">{t('common.save')}</button>
            <button type="button" className="btn btn-secondary" onClick={() => setFormOpen(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t('suppliers.deleteSupplier')}
        footer={
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <button type="button" className="btn btn-danger" onClick={() => void confirmDelete()}>
              {t('suppliers.deleteConfirm')}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleting(null)}>
              {t('common.cancel')}
            </button>
          </div>
        }
      >
        <p>{t('suppliers.deleteExplanation', { name: deleting?.name.ar ?? '' })}</p>
      </Modal>
    </div>
  );
}
