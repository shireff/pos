import type { License } from './license.entity';
import { deriveLicenseStatus, type LicenseStatus, type StoredLicenseStatus } from './license-status';

/**
 * The offline representation of a license.
 *
 * A desktop install has to run and sell with nothing but what it already holds.
 * So the platform signs a snapshot of the license at issue/approval time and the
 * device stores that file locally. Expiry is then checkable with no network at
 * all: the file carries `validTo`, and `verifyOfflineLicense` derives the status
 * from it against the device clock.
 *
 * The signature is Ed25519 over the canonical JSON of `payload`. The device holds
 * only the public key, so a hand-edited `validTo` in the local file fails
 * verification instead of extending a license. Verification needs a runtime
 * Ed25519 implementation; both adapters (Node crypto, WebCrypto) are provided by
 * the caller, which keeps this module pure and testable.
 */
export interface OfflineLicensePayload {
  version: 1;
  licenseId: string;
  companyId: string;
  licenseNumber: string;
  licenseName: string | null;
  issuedBy: string;
  issuedAt: string;
  validFrom: string;
  validTo: string;
  /** The stored status at signing time; expiry is derived on the device. */
  status: StoredLicenseStatus;
  pointsOfSaleLimit: number;
  allowMultiplePos: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
  /** When the platform produced this file. */
  signedAt: string;
  /**
   * The tenant slug this install is licensed for. It is the same identifier the
   * client's web link uses, so a desktop or offline install names its tenant on
   * every request exactly the way the browser does — one concept, one identifier.
   *
   * Optional on purpose: a licence signed before the field existed carries no
   * slug and still verifies (the canonical payload only includes keys that are
   * present), and its install falls back to whatever slug it was configured with.
   */
  tenantSlug?: string;
}

export interface OfflineLicenseFile {
  algorithm: 'ed25519';
  keyId: string;
  payload: OfflineLicensePayload;
  /** Base64 Ed25519 signature over `canonicalLicensePayload(payload)`. */
  signature: string;
}

export interface LicenseSignatureVerifier {
  /** Identifies which public key this verifier holds. */
  readonly keyId: string;
  verify(message: Uint8Array, signature: Uint8Array): Promise<boolean>;
}

export type OfflineLicenseFailure =
  | 'malformed'
  | 'signature_invalid'
  | 'verifier_unavailable'
  | 'company_mismatch'
  | 'not_active';

export interface OfflineLicenseCheck {
  /** True only when the file verifies and its status is active at `asOf`. */
  valid: boolean;
  status: LicenseStatus | 'unknown';
  failure: OfflineLicenseFailure | null;
  canSell: boolean;
  licenseName: string | null;
  licenseNumber: string | null;
  validFrom: string | null;
  validTo: string | null;
  pointsOfSaleLimit: number | null;
  allowMultiplePos: boolean | null;
}

export interface VerifyOfflineLicenseOptions {
  verifier: LicenseSignatureVerifier;
  /** When given, a file signed for another company is rejected. */
  companyId?: string;
  asOf?: Date;
}

const FAILED = (failure: OfflineLicenseFailure, status: LicenseStatus | 'unknown' = 'unknown'): OfflineLicenseCheck => ({
  valid: false,
  status,
  failure,
  canSell: false,
  licenseName: null,
  licenseNumber: null,
  validFrom: null,
  validTo: null,
  pointsOfSaleLimit: null,
  allowMultiplePos: null,
});

/** The bytes the platform signs and the device verifies. */
export function canonicalLicensePayload(payload: OfflineLicensePayload): string {
  return JSON.stringify(payload, Object.keys(payload).sort());
}

/** Builds the payload for a license. Signing happens in the platform adapter. */
export function buildOfflineLicensePayload(
  license: License,
  signedAt: Date,
  tenantSlug?: string,
): OfflineLicensePayload {
  return {
    version: 1,
    licenseId: license.id,
    companyId: license.companyId,
    licenseNumber: license.licenseNumber,
    licenseName: license.licenseName,
    issuedBy: license.issuedBy,
    issuedAt: license.issuedAt,
    validFrom: license.validFrom,
    validTo: license.validTo,
    status: license.storedStatus,
    pointsOfSaleLimit: license.pointsOfSaleLimit,
    allowMultiplePos: license.allowMultiplePos,
    approvedAt: license.approvedAt,
    approvedBy: license.approvedBy,
    signedAt: signedAt.toISOString(),
    // Omitted when unknown, so a licence signed without it keeps the exact
    // canonical bytes it was signed over.
    ...(tenantSlug ? { tenantSlug } : {}),
  };
}

/**
 * Verifies a stored license file and derives its status without touching a
 * server. Fails closed: an unsigned, tampered, unknown-key or unverifiable file
 * never permits selling.
 */
export async function verifyOfflineLicense(
  file: OfflineLicenseFile | null | undefined,
  options: VerifyOfflineLicenseOptions,
): Promise<OfflineLicenseCheck> {
  if (!file || typeof file !== 'object' || !file.payload || typeof file.signature !== 'string') {
    return FAILED('malformed');
  }
  if (file.algorithm !== 'ed25519') return FAILED('malformed');

  const payload = file.payload;
  if (
    payload.version !== 1 ||
    typeof payload.companyId !== 'string' ||
    typeof payload.validFrom !== 'string' ||
    typeof payload.validTo !== 'string'
  ) {
    return FAILED('malformed');
  }
  if (Number.isNaN(new Date(payload.validFrom).getTime()) || Number.isNaN(new Date(payload.validTo).getTime())) {
    return FAILED('malformed');
  }

  if (options.companyId && payload.companyId !== options.companyId) {
    return FAILED('company_mismatch');
  }

  if (file.keyId !== options.verifier.keyId) return FAILED('signature_invalid');

  let verified = false;
  try {
    verified = await options.verifier.verify(
      new TextEncoder().encode(canonicalLicensePayload(payload)),
      base64ToBytes(file.signature),
    );
  } catch {
    return FAILED('verifier_unavailable');
  }
  if (!verified) return FAILED('signature_invalid');

  const status = deriveLicenseStatus(
    payload.status,
    payload.validFrom,
    payload.validTo,
    options.asOf ?? new Date(),
  );

  return {
    valid: status === 'active',
    status,
    failure: status === 'active' ? null : 'not_active',
    canSell: status === 'active',
    licenseName: payload.licenseName,
    licenseNumber: payload.licenseNumber,
    validFrom: payload.validFrom,
    validTo: payload.validTo,
    pointsOfSaleLimit: payload.pointsOfSaleLimit,
    allowMultiplePos: payload.allowMultiplePos,
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(value, 'base64'));
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
