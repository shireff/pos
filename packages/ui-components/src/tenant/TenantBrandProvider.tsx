import React, { createContext, useContext, useMemo } from 'react';
import {
  deriveLicenseStatus,
  resolveDisplayName,
  type StoredTenantLicenseStatus,
  type TenantLicenseStatus,
} from '@packages/shared-kernel';

/**
 * The tenant's name, resolved once for the whole app.
 *
 * Screens read it through `useTenantDisplayName()` instead of rendering a
 * literal or a `companyName` prop, so a screen added later shows the licensed
 * name without being taught the rule. The resolution itself is the shared
 * kernel's single implementation, the same one the API and the offline verifier
 * use.
 */
export interface TenantLicenseInfo {
  licenseName: string | null;
  /**
   * The status as the server (or the offline verifier) reported it. A stored
   * status is derived again here; an already-derived `expired` is kept.
   */
  status: TenantLicenseStatus;
  validFrom: string;
  validTo: string;
}

export interface TenantBrand {
  /** The company's own name, used until a license is active. */
  companyName: string | null;
  license: TenantLicenseInfo | null;
}

interface TenantBrandContextValue {
  displayName: string;
  companyName: string | null;
  license: TenantLicenseInfo | null;
  licenseStatus: string | null;
}

const TenantBrandContext = createContext<TenantBrandContextValue | null>(null);

export interface TenantBrandProviderProps {
  brand: TenantBrand;
  /** Injectable for tests and for a device clock that is not the system one. */
  asOf?: Date;
  children: React.ReactNode;
}

export function TenantBrandProvider({
  brand,
  asOf,
  children,
}: TenantBrandProviderProps): React.ReactElement {
  const value = useMemo<TenantBrandContextValue>(() => {
    const now = asOf ?? new Date();
    const licenseStatus: TenantLicenseStatus | null = brand.license
      ? brand.license.status === 'expired'
        ? 'expired'
        : deriveLicenseStatus(
            brand.license.status as StoredTenantLicenseStatus,
            brand.license.validFrom,
            brand.license.validTo,
            now,
          )
      : null;

    return {
      companyName: brand.companyName,
      license: brand.license,
      licenseStatus,
      displayName: resolveDisplayName({
        companyName: brand.companyName,
        licenseName: brand.license?.licenseName ?? null,
        licenseStatus,
      }),
    };
  }, [brand, asOf]);

  return <TenantBrandContext.Provider value={value}>{children}</TenantBrandContext.Provider>;
}

/**
 * The tenant's display name. Outside a provider it falls back to the product
 * name so a component rendered in isolation still renders.
 */
export function useTenantDisplayName(): string {
  const context = useContext(TenantBrandContext);
  if (context) return context.displayName;
  return resolveDisplayName({});
}

/** The full brand context, for surfaces that also need the license status. */
export function useTenantBrand(): TenantBrandContextValue {
  const context = useContext(TenantBrandContext);
  if (context) return context;
  return {
    companyName: null,
    license: null,
    licenseStatus: null,
    displayName: resolveDisplayName({}),
  };
}
