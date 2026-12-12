import React, { useState } from 'react';
import { useAppDispatch, useAppSelector } from '../../lib/store/hooks';
import {
    createStockTransfer,
    submitTransfer,
    approveTransfer,
    shipTransfer,
    receiveTransfer,
    cancelTransfer,
} from '../../lib/store/inventorySlice';
import { WarehouseSelector, QuantityInput } from '@packages/ui-components';

type WizardStep = 'warehouses' | 'lines' | 'confirm';

export function StockTransferWizard({ onClose }: { onClose: () => void }): React.ReactElement {
    const dispatch = useAppDispatch();
    const { warehouses } = useAppSelector((state) => state.inventory);

    const [step, setStep] = useState<WizardStep>('warehouses');
    const [form, setForm] = useState({
        fromWarehouseId: '',
        toWarehouseId: '',
        lines: [] as { productId: string; variantId?: string | null; quantityRequested: number }[],
        notes: '',
    });
    const [transferId, setTransferId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    // The order the wizard actually works in: choose the two ends, put the
    // goods on the lines, then create the transfer with those lines. Creating it
    // first and typing the lines afterwards would post an empty transfer and
    // leave the numbers on screen going nowhere.
    const handleCreate = async () => {
        setError(null);
        if (!form.fromWarehouseId || !form.toWarehouseId) {
            setError('Choose the warehouse the goods leave and the one they arrive at.');
            return;
        }
        if (form.lines.length === 0 || form.lines.some((line) => !line.productId.trim())) {
            setError('Every line needs a product, and a transfer needs at least one line.');
            return;
        }
        const result = await dispatch(createStockTransfer(form));
        if (createStockTransfer.fulfilled.match(result)) {
            setTransferId(result.payload.id);
            setStep('confirm');
        } else {
            setError(typeof result.payload === 'string' ? result.payload : 'The transfer was not created.');
        }
    };

    const handleSubmit = async () => {
        if (!transferId) return;
        setError(null);
        const results = [
            await dispatch(submitTransfer(transferId)),
            await dispatch(approveTransfer(transferId)),
            await dispatch(shipTransfer(transferId)),
            await dispatch(receiveTransfer(transferId)),
        ];
        const failed = results.find((result) => result.meta.requestStatus !== 'fulfilled');
        if (failed) {
            setError(typeof failed.payload === 'string' ? failed.payload : 'The transfer stopped part way.');
            return;
        }
        onClose();
    };

    const handleCancel = async () => {
        if (!transferId) return;
        await dispatch(cancelTransfer(transferId));
        onClose();
    };

    const addLine = () => {
        setForm({
            ...form,
            lines: [...form.lines, { productId: '', variantId: null, quantityRequested: 1 }],
        });
    };

    const removeLine = (index: number) => {
        setForm({ ...form, lines: form.lines.filter((_, i) => i !== index) });
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className="modal"
                onClick={(e) => e.stopPropagation()}
                style={{
                    maxWidth: 640,
                    // Room inside the box: without it the title and the last button
                    // sit on the modal's own edge on a phone.
                    padding: 'var(--space-4) var(--space-5) var(--space-5)',
                    boxSizing: 'border-box',
                    maxHeight: '90vh',
                    overflowY: 'auto',
                }}
            >
                <h2 className="modal-title">Stock Transfer</h2>

                {step === 'warehouses' && (
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            setError(null);
                            setStep('lines');
                        }}
                        style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
                    >
                        <WarehouseSelector
                            warehouses={warehouses}
                            value={form.fromWarehouseId}
                            onChange={(id) => setForm({ ...form, fromWarehouseId: id })}
                            label="From Warehouse"
                            placeholder="Select source"
                        />
                        <WarehouseSelector
                            warehouses={warehouses}
                            value={form.toWarehouseId}
                            onChange={(id) => setForm({ ...form, toWarehouseId: id })}
                            label="To Warehouse"
                            placeholder="Select destination"
                        />
                        <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
                            <button type="button" className="btn btn-secondary" onClick={onClose}>
                                Cancel
                            </button>
                            <button type="submit" className="btn btn-primary">
                                Next
                            </button>
                        </div>
                    </form>
                )}

                {step === 'lines' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                        {form.lines.map((line, idx) => (
                            <div
                                key={idx}
                                // On a phone this row has to wrap: the product box and
                                // the quantity stay together and the Remove button
                                // drops below them instead of being cut off the edge.
                                style={{
                                    display: 'flex',
                                    gap: 'var(--space-2)',
                                    alignItems: 'flex-end',
                                    flexWrap: 'wrap',
                                }}
                            >
                                <div className="form-field" style={{ flex: '1 1 160px', minWidth: 0 }}>
                                    <label className="form-label">Product ID</label>
                                    <input
                                        className="form-input"
                                        value={line.productId}
                                        onChange={(e) => {
                                            const next = [...form.lines];
                                            next[idx] = { ...next[idx], productId: e.target.value };
                                            setForm({ ...form, lines: next });
                                        }}
                                    />
                                </div>
                                <div className="form-field" style={{ flex: '0 0 auto', minWidth: 0 }}>
                                    <label className="form-label">Qty</label>
                                    <QuantityInput
                                        ariaLabel={`Quantity to move on line ${idx + 1}`}
                                        value={line.quantityRequested}
                                        onChange={(quantityRequested) => {
                                            const next = [...form.lines];
                                            next[idx] = { ...next[idx], quantityRequested };
                                            setForm({ ...form, lines: next });
                                        }}
                                    />
                                </div>
                                <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    onClick={() => removeLine(idx)}
                                >
                                    Remove
                                </button>
                            </div>
                        ))}
                        <button type="button" className="btn btn-secondary" onClick={addLine}>
                            Add Line
                        </button>
                        <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setStep('warehouses')}
                            >
                                Back
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={handleCreate}
                            >
                                Confirm
                            </button>
                        </div>
                        {error && <div className="error-banner">{error}</div>}
                    </div>
                )}

                {step === 'confirm' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                        <p>
                            From: {form.fromWarehouseId} → To: {form.toWarehouseId}
                        </p>
                        <p>Lines: {form.lines.length}</p>
                        {form.lines.map((line, idx) => (
                            <p key={idx} className="num">
                                {line.productId} — {line.quantityRequested}
                            </p>
                        ))}
                        {transferId && (
                            <p style={{ color: 'var(--color-success)' }}>Transfer created: {transferId}</p>
                        )}
                        <div
                            style={{
                                display: 'flex',
                                gap: 'var(--space-2)',
                                justifyContent: 'flex-end',
                                // Three buttons on a phone: wrap rather than run off the
                                // left edge, where the first one becomes unreadable.
                                flexWrap: 'wrap',
                            }}
                        >
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setStep('lines')}
                            >
                                Back
                            </button>
                            <button type="button" className="btn btn-danger" onClick={handleCancel}>
                                Cancel
                            </button>
                            <button type="button" className="btn btn-primary" onClick={handleSubmit}>
                                Submit &amp; Complete
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
