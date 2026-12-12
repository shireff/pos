import React from 'react';
import { useT } from '../i18n';
import { useTenantBrand } from '../tenant/TenantBrandProvider';

/**
 * What the shop sees about its own license.
 *
 * The point of this panel is that a shop waiting on approval must look like a
 * shop waiting on approval, not like a broken till: the pending state says so in
 * words, says who is going to act, and offers the request button when there is
 * nothing pending yet.
 */
export interface LicenseStatusPanelProps {
  licenseNumber?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  /** True while the request is in flight. */
  busy?: boolean;
  onRequest?: () => void;
  error?: string | null;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

export function LicenseStatusPanel({
  licenseNumber,
  validFrom,
  validTo,
  busy = false,
  onRequest,
  error,
}: LicenseStatusPanelProps): React.ReactElement {
  const t = useT();
  const { licenseStatus } = useTenantBrand();

  const status = licenseStatus ?? 'none';
  const headline: Record<string, string> = {
    none: t('license.none.headline'),
    pending: t('license.pending.headline'),
    active: t('license.active.headline'),
    suspended: t('license.suspended.headline'),
    expired: t('license.expired.headline'),
    revoked: t('license.revoked.headline'),
  };
  const detail: Record<string, string> = {
    none: t('license.none.detail'),
    pending: t('license.pending.detail'),
    active: t('license.active.detail', { date: formatDate(validTo) }),
    suspended: t('license.suspended.detail'),
    expired: t('license.expired.detail', { date: formatDate(validTo) }),
    revoked: t('license.revoked.detail'),
  };

  const canRequest = (status === 'none' || status === 'revoked') && Boolean(onRequest);

  return (
    <section className="license-panel" data-license-status={status}>
      <header className="license-panel__header">
        <h2 className="license-panel__title">{t('license.title')}</h2>
        <span className={`license-panel__badge license-panel__badge--${status}`}>
          {t(`license.status.${status}`)}
        </span>
      </header>

      <p className="license-panel__headline">{headline[status] ?? headline.none}</p>
      <p className="license-panel__detail">{detail[status] ?? detail.none}</p>

      <dl className="license-panel__facts">
        {licenseNumber ? (
          <div>
            <dt>{t('license.number')}</dt>
            <dd className="num">{licenseNumber}</dd>
          </div>
        ) : null}
        {validFrom ? (
          <div>
            <dt>{t('license.validFrom')}</dt>
            <dd className="num">{formatDate(validFrom)}</dd>
          </div>
        ) : null}
        {validTo ? (
          <div>
            <dt>{t('license.validTo')}</dt>
            <dd className="num">{formatDate(validTo)}</dd>
          </div>
        ) : null}
      </dl>

      {status === 'pending' ? (
        <p className="license-panel__waiting" role="status">
          {t('license.pending.waiting')}
        </p>
      ) : null}

      {canRequest ? (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onRequest}>
          {busy ? t('common.loading') : t('license.request')}
        </button>
      ) : null}

      {error ? <div className="error-banner">{error}</div> : null}
    </section>
  );
}
