/**
 * The licensing vocabulary every layer shares.
 *
 * It lives in the shared kernel because the same two rules have to hold in the
 * API, in a desktop install with no network, and in the UI that renders a name:
 *
 *  - `expired` is derived from `validTo`, never written by a scheduled job, so a
 *    device that has been offline for a month computes the same answer as the
 *    server.
 *  - Once a license is active, its name is the tenant's display name. Every
 *    surface calls `resolveDisplayName` instead of holding a literal, so a screen
 *    added later inherits the rule.
 */
export type TenantLicenseStatus = 'pending' | 'active' | 'suspended' | 'expired' | 'revoked';

/** What a record may hold: `expired` only ever exists as a derived status. */
export type StoredTenantLicenseStatus = Exclude<TenantLicenseStatus, 'expired'>;

/** The product's own name, used only when a tenant has no name of its own. */
export const DEFAULT_TENANT_NAME = 'Smart Retail OS';

/**
 * Suspension and revocation are administrative and outrank the calendar: a
 * revoked license stays revoked after `validTo`, and a suspended one stays
 * suspended. Anything else that has run out of validity reads `expired`, and a
 * license whose `validFrom` is still ahead reads `pending`.
 */
export function deriveLicenseStatus(
  stored: StoredTenantLicenseStatus,
  validFrom: string,
  validTo: string,
  asOf: Date = new Date(),
): TenantLicenseStatus {
  if (stored === 'revoked' || stored === 'suspended') return stored;

  const at = asOf.getTime();
  if (at >= new Date(validTo).getTime()) return 'expired';
  if (stored === 'active' && at < new Date(validFrom).getTime()) return 'pending';
  return stored;
}

export interface TenantIdentityInput {
  /** The name the company signed up with, kept as the fallback. */
  companyName?: string | null;
  /** The license's name, if it has one. */
  licenseName?: string | null;
  /** The license status as of now, already derived. */
  licenseStatus?: TenantLicenseStatus | null;
}

/** The single rule for what a tenant is called right now. */
export function resolveDisplayName(input: TenantIdentityInput): string {
  if (input.licenseStatus === 'active') {
    const licensed = input.licenseName?.trim();
    if (licensed) return licensed;
  }

  const own = input.companyName?.trim();
  return own && own.length > 0 ? own : DEFAULT_TENANT_NAME;
}
