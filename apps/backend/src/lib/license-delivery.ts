import crypto from 'crypto';
import { licenseContentKey, type License } from '@packages/domain-billing';

/**
 * "Did the shop pick up the license I approved?"
 *
 * The master panel approves a license and, without this, has no idea whether the
 * shop can sell: the approval is a row, the shop's ability to sell is a signed
 * file on a till in another building. Every time a client fetches its license the
 * delivery is recorded, and the panel compares the fingerprint of what was
 * delivered with the fingerprint of the license as it stands now. Equal means the
 * shop holds exactly what he approved; different means it holds an older copy and
 * will pick the new one up on its next fetch.
 */
export function licenseFingerprint(license: License): string {
  return crypto.createHash('sha256').update(licenseContentKey(license)).digest('hex').slice(0, 32);
}

export interface LicenseDeliveryInfo {
  /** When a client last fetched this license, or null if it never has. */
  readonly lastFetchedAt: string | null;
  /** Which license that client got, for support to compare. */
  readonly deliveredFingerprint: string | null;
  /** True when the delivered copy is the license as it stands now. */
  readonly matchesApproved: boolean;
  /** The device that fetched it, when it identified itself. */
  readonly lastDeviceId: string | null;
}

export function describeLicenseDelivery(license: License): LicenseDeliveryInfo {
  return {
    lastFetchedAt: license.lastDeliveredAt,
    deliveredFingerprint: license.lastDeliveredFingerprint,
    matchesApproved:
      license.lastDeliveredFingerprint !== null &&
      license.lastDeliveredFingerprint === licenseFingerprint(license),
    lastDeviceId: license.lastDeliveredDeviceId,
  };
}
