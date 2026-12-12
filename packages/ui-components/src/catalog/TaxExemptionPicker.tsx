/**
 * The exemption picker.
 *
 * Three things this screen has to get right, in this order:
 *
 *  1. The warning is part of the control, not a link to a terms page. The
 *     person choosing has to read, at the moment they choose, that the
 *     classification is their responsibility and that the software only applies
 *     what they pick. It cannot be dismissed, and it is written in the same
 *     voice as the rest of the product.
 *  2. The statutory wording and its reference sit next to the entry, so a shop
 *     can match its goods to the law and show an inspector why it chose that
 *     entry. Where an entry carries a caveat (a sunset clause, a qualification
 *     only the authority can give), the caveat is shown here too, not only in
 *     the docs.
 *  3. Nothing is pickable while the switch is off for the tenant, and the screen
 *     says why rather than showing a control that does nothing.
 */
import { useMemo, useState } from 'react';
import { TAX_MARKETS, type ExemptionEntry, type TaxMarket } from '@packages/domain-tax';
import { useT } from '../i18n';

export interface TaxExemptionPickerProps {
  market: TaxMarket;
  /** The entries for this tenant's market. Never a mixed list. */
  entries: readonly ExemptionEntry[];
  /** The entry code currently stored on the product, or null. */
  value: string | null;
  /** False when the tenant's exemption switch is off. */
  enabled: boolean;
  /** ISO instant the stored exemption starts applying, when there is one. */
  effectiveFrom?: string | null;
  disabled?: boolean;
  onChange: (entryCode: string | null) => void;
}

export function TaxExemptionPicker({
  market,
  entries,
  value,
  enabled,
  effectiveFrom,
  disabled,
  onChange,
}: TaxExemptionPickerProps): React.ReactElement {
  const t = useT();
  const [preview, setPreview] = useState<string | null>(value);

  const byTreatment = useMemo(() => {
    const groups: Record<string, ExemptionEntry[]> = { exempt: [], zero_rated: [] };
    for (const entry of entries) groups[entry.treatment].push(entry);
    return groups;
  }, [entries]);

  const selected = entries.find((entry) => entry.code === preview) ?? null;
  const locked = !enabled || disabled;

  return (
    // minWidth: 0 on the grid and on every child: a grid item defaults to
    // min-width:auto, so the native select — which sizes itself to its longest
    // option — pushed the whole card past the viewport edge and clipped the
    // statutory text. Found by rendering it, not by reading the markup.
    <section
      className="card"
      style={{
        padding: 'var(--space-4)',
        display: 'grid',
        gap: 'var(--space-3)',
        minWidth: 0,
        maxWidth: '100%',
        overflowWrap: 'anywhere',
      }}
    >
      <header>
        <h3 style={{ margin: 0 }}>{t('taxExemption.title')}</h3>
        <p className="muted" style={{ margin: 0 }}>
          {t('taxExemption.subtitle')} · {TAX_MARKETS[market].nameAr}
        </p>
      </header>

      {!enabled && (
        <div
          role="status"
          className="notice notice-info"
          style={{
            background: 'var(--color-surface-muted, #f3f4f6)',
            borderRadius: 'var(--radius-md, 8px)',
            padding: 'var(--space-3)',
          }}
        >
          <strong>{t('taxExemption.off')}</strong>
          <p style={{ margin: 0 }}>{t('taxExemption.offHint')}</p>
        </div>
      )}

      <label htmlFor="tax-exemption-entry">{t('taxExemption.pick')}</label>
      <select
        id="tax-exemption-entry"
        style={{ width: '100%', minWidth: 0, maxWidth: '100%' }}
        value={preview ?? ''}
        disabled={locked}
        onChange={(event) => {
          const next = event.target.value === '' ? null : event.target.value;
          setPreview(next);
          onChange(next);
        }}
      >
        <option value="">{`${t('taxExemption.none')} — ${t('taxExemption.noneHint')}`}</option>
        {byTreatment.exempt.length > 0 && (
          <optgroup label={t('taxExemption.treatment.exempt')}>
            {byTreatment.exempt.map((entry) => (
              <option key={entry.code} value={entry.code}>
                {entry.labelAr === entry.labelEn ? entry.labelAr : `${entry.labelAr} / ${entry.labelEn}`}
              </option>
            ))}
          </optgroup>
        )}
        {byTreatment.zero_rated.length > 0 && (
          <optgroup label={t('taxExemption.treatment.zeroRated')}>
            {byTreatment.zero_rated.map((entry) => (
              <option key={entry.code} value={entry.code}>
                {entry.labelAr === entry.labelEn ? entry.labelAr : `${entry.labelAr} / ${entry.labelEn}`}
              </option>
            ))}
          </optgroup>
        )}
      </select>

      {selected && (
        <div
          className="card"
          style={{ padding: 'var(--space-3)', display: 'grid', gap: 'var(--space-2)', minWidth: 0 }}
        >
          <div>
            <strong>{t('taxExemption.reference')}: </strong>
            <span dir="rtl">{selected.reference.provision}</span>
            <br />
            <span className="muted">{selected.reference.provisionEn}</span>
            <br />
            <span className="muted">{selected.reference.law}</span>
            <br />
            <span className="muted">{selected.reference.lawEn}</span>
            {selected.reference.amendedBy && (
              <>
                <br />
                <span className="muted">{selected.reference.amendedBy}</span>
              </>
            )}
          </div>
          <div>
            <strong>{t('taxExemption.officialText')}: </strong>
            <p dir="rtl" style={{ margin: 0 }}>{selected.officialTextAr}</p>
          </div>
          {selected.noteAr && (
            <div
            role="note"
            className="notice notice-warning"
            style={{
              background: 'var(--color-warning-soft)',
              color: 'var(--color-warning-on)',
              borderRadius: 'var(--radius-md, 8px)',
              padding: 'var(--space-2)',
            }}
          >
              <strong>{t('taxExemption.note')}: </strong>
              <span dir="rtl">{selected.noteAr}</span>
            </div>
          )}
          <div className="muted">
            {t('taxExemption.treatment.' + (selected.treatment === 'zero_rated' ? 'zeroRated' : 'exempt'))}
            {effectiveFrom ? ` · ${t('taxExemption.effective')} ${effectiveFrom}` : ''}
          </div>
        </div>
      )}

      {/* The warning is permanent and part of the control. */}
      <div
        role="alert"
        className="notice notice-warning"
        style={{
          minWidth: 0,
          background: 'var(--color-warning-soft)',
          color: 'var(--color-warning-on)',
          borderInlineStart: '4px solid var(--color-warning)',
          borderRadius: 'var(--radius-md, 8px)',
          padding: 'var(--space-3)',
        }}
      >
        <strong>{t('taxExemption.warning.title')}</strong>
        <p style={{ margin: 'var(--space-1) 0 0' }}>{t('taxExemption.warning.body')}</p>
        <p className="muted" style={{ margin: 'var(--space-1) 0 0' }}>
          {t('taxExemption.issuedInvoicesSafe')}
        </p>
        <p className="muted" style={{ margin: 'var(--space-1) 0 0' }}>
          {t('taxExemption.audited')}
        </p>
      </div>
    </section>
  );
}
