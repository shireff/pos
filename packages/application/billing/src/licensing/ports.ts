import type { License, LicenseStatus, OfflineLicenseFile } from '@packages/domain-billing';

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
