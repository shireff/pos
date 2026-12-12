/**
 * License status vocabulary.
 *
 * Five states, and only `active` unlocks anything. `expired` is never written to
 * storage by a background job: it is derived from `validTo` at read time, so a
 * device or a server that never runs the nightly sweep still sees the license as
 * expired the moment the clock passes its end date.
 */
import {
  deriveLicenseStatus as deriveStatus,
  type StoredTenantLicenseStatus,
  type TenantLicenseStatus,
} from '@packages/shared-kernel';

export type LicenseStatus = TenantLicenseStatus;

export const LICENSE_STATUSES: readonly LicenseStatus[] = [
  'pending',
  'active',
  'suspended',
  'expired',
  'revoked',
] as const;

/** The statuses a record can hold. `expired` is derived, never stored. */
export type StoredLicenseStatus = StoredTenantLicenseStatus;

export const STORED_LICENSE_STATUSES: readonly StoredLicenseStatus[] = [
  'pending',
  'active',
  'suspended',
  'revoked',
] as const;

export function isLicenseStatus(value: unknown): value is LicenseStatus {
  return typeof value === 'string' && (LICENSE_STATUSES as readonly string[]).includes(value);
}

export function isStoredLicenseStatus(value: unknown): value is StoredLicenseStatus {
  return typeof value === 'string' && (STORED_LICENSE_STATUSES as readonly string[]).includes(value);
}

/** Only an active license permits selling, registering a POS terminal or branding. */
export function isUnlockingStatus(status: LicenseStatus): boolean {
  return status === 'active';
}

/**
 * The derivation itself lives in the shared kernel, so the offline verifier and
 * the UI compute expiry from the same code as the domain and the API.
 */
export function deriveLicenseStatus(
  stored: StoredLicenseStatus,
  validFrom: string,
  validTo: string,
  asOf: Date = new Date(),
): LicenseStatus {
  return deriveStatus(stored, validFrom, validTo, asOf);
}
