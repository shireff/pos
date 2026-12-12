import React, { useState } from 'react';
import { useT, Icon, WarehouseSelector, parseQuantityText } from '@packages/ui-components';
import { useAppDispatch, useAppSelector } from '../../lib/store/hooks';
import { receivePurchaseOrder, type PurchaseOrder } from '../../lib/store/purchasingSlice';
import { fetchWarehouses } from '../../lib/store/inventorySlice';
import { useEffect } from 'react';

const DISCREPANCY_TYPES = ['quantity_shortage', 'quality_rejection', 'wrong_item'] as const;

const DISCREPANCY_LABEL_KEYS: Record<string, string> = {
  quantity_shortage: 'purchasing.discrepancy.quantityShortage',
  quality_rejection: 'purchasing.discrepancy.qualityRejection',
  wrong_item: 'purchasing.discrepancy.wrongItem',
};

export function GoodsReceiptScreen({
  purchaseOrder,
  onDone,
}: {
  purchaseOrder: PurchaseOrder;
  onDone: () => void;
}): React.ReactElement {
  const t = useT();
  const dispatch = useAppDispatch();
  const warehouses = useAppSelector((s) => s.inventory.warehouses);
  const [warehouseId, setWarehouseId] = useState('');
  const [notes, setNotes] = useState('');
  const [entries, setEntries] = useState<Record<string, { qty: string; flag: string; note: string }>>(() =>
    Object.fromEntries(
      purchaseOrder.lines.map((l) => [l.id, { qty: String(l.orderedQuantity), flag: '', note: '' }]),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    dispatch(fetchWarehouses());
  }, [dispatch]);

  const update = (lineId: string, patch: Partial<{ qty: string; flag: string; note: string }>) =>
    setEntries((prev) => ({ ...prev, [lineId]: { ...prev[lineId], ...patch } }));

  const submit = async () => {
    setError(null);
    if (!warehouseId) {
      setError(t('purchasing.errSelectWarehouse'));
      return;
    }
    setSubmitting(true);
    try {
      // Zero is a real answer here (the delivery did not come) and so is 1.25 kg.
      // The reading happens inside the try: a refused quantity has to say which
      // box is wrong instead of rejecting the promise the button awaits.
      const lines = purchaseOrder.lines.map((l) => {
        const e = entries[l.id];
        const qty = parseQuantityText(e.qty, { allowZero: true });
        if (qty === null) {
          throw new Error(t('purchasing.errRcvQtyDecimal'));
        }
        const flag = e.flag || (qty < l.orderedQuantity ? 'quantity_shortage' : null);
        return {
          lineId: l.id,
          warehouseId,
          receivedQuantity: qty,
          discrepancyType: flag || null,
          discrepancyNotes: e.note || null,
        };
      });
      await dispatch(
        receivePurchaseOrder({ id: purchaseOrder.id, notes: notes || null, lines }),
      ).unwrap();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('purchasing.errReceiveFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="receipt-screen">
      <WarehouseSelector
        warehouses={warehouses}
        value={warehouseId}
        onChange={setWarehouseId}
        label={t('purchasing.receivingWarehouse')}
        placeholder={t('purchasing.selectWarehouse')}
      />

      <div className="receipt-lines">
        {purchaseOrder.lines.map((l) => {
          const e = entries[l.id];
          return (
            <div className="receipt-line" key={l.id}>
              <div className="receipt-line__head">
                <span>{l.productId}</span>
                <span className="num">{t('purchasing.orderedLabel', { qty: l.orderedQuantity })}</span>
              </div>
              <div className="receipt-line__controls">
                <input
                  className="form-input num"
                  value={e.qty}
                  onChange={(ev) => update(l.id, { qty: ev.target.value })}
                  inputMode="decimal"
                  aria-label={t('purchasing.receivedQty')}
                />
                <label className="receipt-flag">
                  <input
                    type="checkbox"
                    checked={Boolean(e.flag)}
                    onChange={(ev) => update(l.id, { flag: ev.target.checked ? 'quantity_shortage' : '' })}
                  />
                  {t('purchasing.discrepancy')}
                </label>
              </div>
              {e.flag && (
                <select
                  className="form-input"
                  value={e.flag}
                  onChange={(ev) => update(l.id, { flag: ev.target.value })}
                >
                  {DISCREPANCY_TYPES.map((d) => (
                    <option key={d} value={d}>{t(DISCREPANCY_LABEL_KEYS[d])}</option>
                  ))}
                </select>
              )}
              <input
                className="form-input"
                value={e.note}
                onChange={(ev) => update(l.id, { note: ev.target.value })}
                placeholder={t('purchasing.discrepancyNotes')}
              />
            </div>
          );
        })}
      </div>

      <div className="form-field">
        <label className="form-label">{t('purchasing.receiptNotes')}</label>
        <textarea className="form-input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <button className="btn btn-primary btn-block" onClick={submit} disabled={submitting}>
        {submitting ? t('purchasing.saving') : (<><Icon name="check" size={16} /> {t('purchasing.confirmReceipt')}</>)}
      </button>
      {error && <div className="error-banner">{error}</div>}
    </div>
  );
}
