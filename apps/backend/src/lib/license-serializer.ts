import type { License, LicenseStatus } from '@packages/domain-billing';

/**
 * The license object other surfaces build against.
 *
 * Exactly the contract fields, with `status` carrying the *derived* status so a
 * license past its `validTo` reads `expired` here without anything having to run.
 */
export interface LicenseDto {
  id: string;
  companyId: string;
  licenseNumber: string;
  issuedBy: string;
  issuedAt: string;
  validFrom: string;
  validTo: string;
  status: LicenseStatus;
  licenseName: string | null;
  pointsOfSaleLimit: number;
  allowMultiplePos: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
  notes: string | null;
}

export function serializeLicense(license: License, asOf: Date = new Date()): LicenseDto {
  return {
    id: license.id,
    companyId: license.companyId,
    licenseNumber: license.licenseNumber,
    issuedBy: license.issuedBy,
    issuedAt: license.issuedAt,
    validFrom: license.validFrom,
    validTo: license.validTo,
    status: license.statusAt(asOf),
    licenseName: license.licenseName,
    pointsOfSaleLimit: license.pointsOfSaleLimit,
    allowMultiplePos: license.allowMultiplePos,
    approvedAt: license.approvedAt,
    approvedBy: license.approvedBy,
    notes: license.notes,
  };
}
