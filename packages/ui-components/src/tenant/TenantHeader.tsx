import React from 'react';
import { useTenantBrand } from './TenantBrandProvider';

/**
 * The app header's identity block: the tenant's name as the app shows it.
 *
 * Desktop, web and Android all render this instead of their own title, which is
 * what makes the license name appear in the header of every level from one
 * place. An inactive or missing license falls back to the company's own name.
 */
export interface TenantHeaderProps {
  icon?: React.ReactNode;
  /** Shown next to the name, e.g. a subscription status badge. */
  badge?: React.ReactNode;
  subtitle?: string;
}

export function TenantHeader({ icon, badge, subtitle }: TenantHeaderProps): React.ReactElement {
  const { displayName, licenseStatus } = useTenantBrand();

  return (
    <div className="tenant-header" data-license-status={licenseStatus ?? 'none'}>
      {icon ? <span className="tenant-header__icon">{icon}</span> : null}
      <div className="tenant-header__text">
        <span className="tenant-header__name" data-testid="tenant-name">
          {displayName}
        </span>
        {subtitle ? <span className="tenant-header__subtitle">{subtitle}</span> : null}
      </div>
      {badge ? <span className="tenant-header__badge">{badge}</span> : null}
    </div>
  );
}
