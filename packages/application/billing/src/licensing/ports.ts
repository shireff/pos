import type {
  License,
  LicenseStatus,
  LiveTrial,
  OfflineLicenseFile,
  StoredLicenseStatus,
} from '@packages/domain-billing';

/** How a license is persisted. The unique index on license_number backs `save`. */
export interface LicenseRepository {
  findById(id: string): Promise<License | null>;
  findByNumber(licenseNumber: string): Promise<License | null>;
  /** Every license for a company, newest first. */
  findByCompany(companyId: string): Promise<License[]>;
  /** The license currently holding the company's one active slot, if any. */
  findActiveByCompany(companyId: string): Promise<License | null>;
  findPendingByCompany(companyId: string): Promise<License | null>;
  list(filter?: LicenseListFilter): Promise<License[]>;
  save(license: License): Promise<void>;
  /**
   * Writes the license only if the stored record still holds `expectedStatus`.
   *
   * This is what makes an approval atomic: two clicks, or two admins, race on
   * one pending row and exactly one of them matches. Returns false when nothing
   * matched, which the caller reports as the license no longer being approvable.
   */
  saveIfStatus(license: License, expectedStatus: StoredLicenseStatus): Promise<boolean>;
  /**
   * Records that a client fetched its license. A narrow write of three fields, so
   * a fetch never races an approval for the rest of the record.
   */
  recordDelivery(
    licenseId: string,
    delivery: { at: string; fingerprint: string; deviceId: string | null },
  ): Promise<void>;
}

export interface LicenseListFilter {
  companyId?: string;
  status?: LicenseStatus;
}

/** The company record the license is created from. */
export interface CompanyProfile {
  id: string;
  name: string;
}

export interface CompanyProfileReader {
  getCompany(companyId: string): Promise<CompanyProfile | null>;
}

/**
 * Where a client's trial lives.
 *
 * The trial is the platform's own record, opened when the master creates a client,
 * and it is not a licence: it has no number and no signature. The selling gate asks
 * this port rather than reading a subscription row itself, so the trial has one
 * reader and one meaning.
 */
export interface TrialReader {
  /** The live trial for a company, or null when it has none or it has ended. */
  findLiveTrial(companyId: string, asOf: Date): Promise<LiveTrial | null>;
}

/** Injected so tests can pin "now" and so expiry is derived consistently. */
export interface LicenseClock {
  now(): Date;
}

export const systemLicenseClock: LicenseClock = { now: () => new Date() };

/** The append-only record of who did what to a license. */
export type LicenseAuditAction =
  | 'license_requested'
  | 'license_issued'
  | 'license_approved'
  | 'license_suspended'
  | 'license_revoked'
  | 'license_terms_updated';

export interface LicenseAuditEntry {
  action: LicenseAuditAction;
  licenseId: string;
  companyId: string;
  actorId: string;
  reason: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

export interface LicenseAuditTrail {
  record(entry: LicenseAuditEntry): Promise<void>;
}

/** Signs the offline snapshot a device stores. Implemented by the platform. */
export interface OfflineLicenseSigner {
  readonly keyId: string;
  sign(license: License, signedAt: Date): Promise<OfflineLicenseFile>;
}

/** POS terminals already registered for a company, used by the limit check. */
export interface PosTerminalRegistry {
  countActiveTerminals(companyId: string): Promise<number>;
  hasTerminal(companyId: string, deviceFingerprint: string): Promise<boolean>;
}
