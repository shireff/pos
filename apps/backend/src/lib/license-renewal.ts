import * as fs from 'fs';
import * as path from 'path';
import {
  verifyOfflineLicense,
  type License,
  type OfflineLicenseFile,
  type OfflineLicensePayload,
} from '@packages/domain-billing';
import { layoutFor, resolveDataRoot } from '@packages/infrastructure-desktop-provisioning/src/paths';
import { NodeEd25519LicenseVerifier } from '@packages/infrastructure-desktop-provisioning/src/license-file';
import { LICENSE_SIGNING_KEY_ID, licensePublicKeyBase64, signOfflineLicense } from './license-signing';

/**
 * Keeping the license file in the data folder current.
 *
 * A renewal must not need a person at the shop. Whenever the API is reachable and
 * the license row has moved on — a later `validTo`, a new name, new limits, a
 * suspension — the file on disk is re-signed from the row and replaced. A device
 * that cannot reach the API keeps using the file it has, verified with the public
 * key exactly as before, so nothing unverified is ever trusted.
 *
 * The write is atomic (temp file, then rename) so a power cut mid-write leaves the
 * previous license in place rather than half a file.
 */
export type RenewalReason =
  | 'installed-current'
  | 'renewed'
  | 'installed-missing'
  | 'installed-invalid'
  | 'write-failed';

export interface RenewalResult {
  /** The file to serve: the installed one when it is current, else a fresh one. */
  readonly file: OfflineLicenseFile;
  readonly reinstalled: boolean;
  readonly reason: RenewalReason;
}

function licenseFilePath(): string {
  return layoutFor(resolveDataRoot()).licenseFile;
}

/** The fields that make two copies of a license the same license. */
function sameLicense(payload: OfflineLicensePayload, license: License): boolean {
  return (
    payload.licenseId === license.id &&
    payload.companyId === license.companyId &&
    payload.licenseNumber === license.licenseNumber &&
    payload.licenseName === license.licenseName &&
    payload.status === license.storedStatus &&
    payload.validFrom === license.validFrom &&
    payload.validTo === license.validTo &&
    payload.pointsOfSaleLimit === license.pointsOfSaleLimit &&
    payload.allowMultiplePos === license.allowMultiplePos &&
    payload.approvedAt === license.approvedAt &&
    payload.approvedBy === license.approvedBy
  );
}

function writeAtomically(file: OfflineLicenseFile): void {
  const target = licenseFilePath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(file, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(temporary, target);
}

async function readInstalled(): Promise<OfflineLicenseFile | null> {
  const target = licenseFilePath();
  if (!fs.existsSync(target)) return null;
  try {
    return JSON.parse(fs.readFileSync(target, 'utf-8')) as OfflineLicenseFile;
  } catch {
    return null;
  }
}

/**
 * Brings the installed file in line with the license the API just read.
 *
 * Called with an active license. If the installed file already describes it, the
 * file is reused rather than re-signed on every request, which keeps the device's
 * stored copy stable; otherwise a fresh signed file replaces it.
 */
export async function refreshInstalledLicense(
  license: License,
  asOf: Date = new Date(),
): Promise<RenewalResult> {
  const installed = await readInstalled();

  if (installed) {
    const check = await verifyOfflineLicense(installed, {
      verifier: new NodeEd25519LicenseVerifier(licensePublicKeyBase64(), LICENSE_SIGNING_KEY_ID),
      companyId: license.companyId,
      asOf,
    });

    if (check.valid && sameLicense(installed.payload, license)) {
      return { file: installed, reinstalled: false, reason: 'installed-current' };
    }
  }

  const fresh = signOfflineLicense(license, asOf);

  try {
    writeAtomically(fresh);
  } catch {
    // A read-only data folder must not stop the shop: the device still gets a
    // verified file over the API, it just is not persisted here.
    return { file: fresh, reinstalled: false, reason: 'write-failed' };
  }

  return {
    file: fresh,
    reinstalled: true,
    reason: installed ? 'renewed' : 'installed-missing',
  };
}

/**
 * Removes the installed file when the license no longer permits selling.
 *
 * A suspended or revoked license must stop working on the device too, not only
 * on the server; leaving an active-looking file behind would let the offline path
 * keep selling under a license that was taken away.
 */
export function clearInstalledLicense(): boolean {
  const target = licenseFilePath();
  try {
    if (!fs.existsSync(target)) return false;
    fs.rmSync(target);
    return true;
  } catch {
    return false;
  }
}
