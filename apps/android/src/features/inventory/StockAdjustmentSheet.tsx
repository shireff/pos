import React, { useState } from 'react';
import { useAppDispatch, useAppSelector } from '../../lib/store/hooks';
import { createStockAdjustment } from '../../lib/store/inventorySlice';
import { WarehouseSelector, SignedQuantityInput } from '@packages/ui-components';

export function StockAdjustmentSheet({
    onClose,
    productId,
    warehouseId,
}: {
    onClose: () => void;
    productId?: string;
    warehouseId?: string;
}): React.ReactElement {
    const dispatch = useAppDispatch();
    const { warehouses } = useAppSelector((state) => state.inventory);

    const [form, setForm] = useState({
        productVariantId: productId ?? '',
        warehouseId: warehouseId ?? '',
        delta: 0,
        reason: '',
    });
    const [error, setError] = useState<string | null>(null);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        // A zero change is not an adjustment: it would post a movement that moves
        // nothing and leave the shop believing it corrected the shelf.
        if (form.delta === 0) {
            setError('Choose whether the stock goes down or up, and by how much.');
            return;
        }
        const result = await dispatch(createStockAdjustment(form));
        if (createStockAdjustment.fulfilled.match(result)) {
            onClose();
        } else {
            setError(typeof result.payload === 'string' ? result.payload : 'The adjustment was not saved.');
        }
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className="modal"
                onClick={(e) => e.stopPropagation()}
                style={{
                    position: 'fixed',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    top: 'auto',
                    maxWidth: 'none',
                    margin: 0,
                    borderTopLeftRadius: 16,
                    borderTopRightRadius: 16,
                    // A sheet that reaches the screen edges needs room inside it,
                    // or the last button sits under the phone's thumb and its edge.
                    padding: 'var(--space-4) var(--space-5) var(--space-6)',
                    boxSizing: 'border-box',
                    maxHeight: '90vh',
                    overflowY: 'auto',
                }}
            >
                <h2 className="modal-title">Stock Adjustment</h2>
                <form
                    onSubmit={handleSubmit}
                    style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
                >
                    <div className="form-field">
                        <label className="form-label">Product Variant ID</label>
                        <input
                            className="form-input"
                            value={form.productVariantId}
                            onChange={(e) => setForm({ ...form, productVariantId: e.target.value })}
                            required
                        />
                    </div>
                    <WarehouseSelector
                        warehouses={warehouses}
                        value={form.warehouseId}
                        onChange={(id) => setForm({ ...form, warehouseId: id })}
                        label="Warehouse"
                        placeholder="Select warehouse"
                    />
                    <div className="form-field">
                        <label className="form-label">Quantity Delta (+/-)</label>
                        <SignedQuantityInput
                            ariaLabel="Size of the change"
                            decreaseLabel="Take out"
                            increaseLabel="Add"
                            value={form.delta}
                            onChange={(delta) => setForm({ ...form, delta })}
                        />
                        <p className="form-hint" style={{ margin: 0 }}>
                            {form.delta === 0 ? 'No change yet' : `Change: ${form.delta}`}
                        </p>
                    </div>
                    <div className="form-field">
                        <label className="form-label">Reason</label>
                        <textarea
                            className="form-input"
                            value={form.reason}
                            onChange={(e) => setForm({ ...form, reason: e.target.value })}
                            required
                        />
                    </div>
                    {error && <div className="error-banner">{error}</div>}
                    <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-secondary" onClick={onClose}>
                            Cancel
                        </button>
                        <button type="submit" className="btn btn-primary">
                            Submit Adjustment
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
