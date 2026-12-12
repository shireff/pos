import * as fs from 'fs';
import { License, type LicenseStatus, type OfflineLicenseFile } from '@packages/domain-billing';
// Deep imports on purpose: the package index pulls the provisioning CLI and its
// database client into every route that only needs the data-folder layout.
import { layoutFor, resolveDataRoot } from '@packages/infrastructure-desktop-provisioning/src/paths';
import { NodeEd25519LicenseVerifier } from '@packages/infrastructure-desktop-provisioning/src/license-file';
import { verifyOfflineLicense } from '@packages/domain-billing';
import { LICENSE_SIGNING_KEY_ID, licensePublicKeyBase64 } from './license-signing';

/**
 * The license the installer placed in the data folder.
 *
 * A shop with no internet on the day it is installed has no license row to read:
 * the file he signed and the installer verified is the whole license. The local
 * backend reads it here, verifies it again with the public key only, and serves
 * it as the tenant's license — the same file, the same check the device runs.
 *
 * The database stays the source of truth: this is only consulted when the company
 * has no license row at all.
 */
export interface InstalledLicense {
  readonly license: License;
  readonly file: OfflineLicenseFile;
}

function licenseFilePath(): string {
  return layoutFor(resolveDataRoot()).licenseFile;
}

export async function loadInstalledLicense(
  companyId: string,
  asOf: Date = new Date(),
): Promise<InstalledLicense | null> {
  const path = licenseFilePath();
  if (!fs.existsSync(path)) return null;

  let file: OfflineLicenseFile;
  try {
    file = JSON.parse(fs.readFileSync(path, 'utf-8')) as OfflineLicenseFile;
  } catch {
    return null;
  }

  let check;
  try {
    check = await verifyOfflineLicense(file, {
      verifier: new NodeEd25519LicenseVerifier(licensePublicKeyBase64(), LICENSE_SIGNING_KEY_ID),
      companyId,
      asOf,
    });
  } catch {
    return null;
  }

  if (!check.valid) return null;

  const payload = file.payload;
  return {
    file,
    license: License.reconstitute({
      id: payload.licenseId,
      companyId: payload.companyId,
      licenseNumber: payload.licenseNumber,
      issuedBy: payload.issuedBy,
      issuedAt: payload.issuedAt,
      validFrom: payload.validFrom,
      validTo: payload.validTo,
      status: payload.status,
      licenseName: payload.licenseName,
      pointsOfSaleLimit: payload.pointsOfSaleLimit,
      allowMultiplePos: payload.allowMultiplePos,
      approvedAt: payload.approvedAt,
      approvedBy: payload.approvedBy,
      notes: null,
      createdAt: payload.signedAt,
      updatedAt: payload.signedAt,
    }),
  };
}

/** Re-exported so callers do not need the domain type just to name the status. */
export type { LicenseStatus };
