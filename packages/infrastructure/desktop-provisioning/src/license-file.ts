import crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  verifyOfflineLicense,
  type LicenseSignatureVerifier,
  type OfflineLicenseCheck,
  type OfflineLicenseFile,
} from '@packages/domain-billing';
import { layoutFor, type DataLayout } from './paths';

/**
 * The signed license file an installation runs under.
 *
 * A shop with no internet on the day it is installed would otherwise be stuck:
 * the app verifies its license offline and fails closed, so the only way in is a
 * file he signs and the installer places in the data folder. This module is that
 * door, and it is deliberately the same check the device runs later — the same
 * `verifyOfflineLicense`, the same public key, the same derivation of expiry from
 * `validTo`. Nothing here trusts the file because it was supplied; it is verified
 * before it is written and verified again every time it is read.
 */
export type LicenseFileErrorCode =
  | 'LICENSE_FILE_MISSING'
  | 'LICENSE_FILE_UNREADABLE'
  | 'LICENSE_FILE_INVALID'
  | 'LICENSE_FILE_EXPIRED'
  | 'LICENSE_FILE_WRONG_COMPANY';

export class LicenseFileError extends Error {
  public readonly name = 'LicenseFileError';

  public constructor(
    public readonly code: LicenseFileErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** SPKI prefix that turns a raw 32-byte Ed25519 public key into a DER key. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** Verifies with the platform's public key only — no secret on the shop's machine. */
export class NodeEd25519LicenseVerifier implements LicenseSignatureVerifier {
  private readonly publicKey: crypto.KeyObject;

  public constructor(
    publicKeyB64: string,
    public readonly keyId: string,
  ) {
    const raw = Buffer.from(publicKeyB64, 'base64');
    if (raw.length !== 32) {
      throw new LicenseFileError(
        'LICENSE_FILE_INVALID',
        'The license public key must be a base64 raw Ed25519 key (32 bytes).',
      );
    }
    this.publicKey = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
      format: 'der',
      type: 'spki',
    });
  }

  public async verify(message: Uint8Array, signature: Uint8Array): Promise<boolean> {
    try {
      return crypto.verify(null, Buffer.from(message), this.publicKey, Buffer.from(signature));
    } catch {
      return false;
    }
  }
}

export interface LicenseVerificationOptions {
  /** Base64 raw 32-byte Ed25519 public key. */
  readonly publicKey: string;
  /** The key id the platform stamps into each file. */
  readonly keyId: string;
  /** When given, a file signed for another company is rejected. */
  readonly companyId?: string;
  readonly asOf?: Date;
}

function readFileObject(source: string): OfflineLicenseFile {
  let raw: string;
  try {
    raw = fs.readFileSync(source, 'utf-8');
  } catch (error) {
    throw new LicenseFileError(
      'LICENSE_FILE_UNREADABLE',
      `The license file ${source} could not be read: ${error instanceof Error ? error.message : String(error)}.`,
    );
  }

  try {
    return JSON.parse(raw) as OfflineLicenseFile;
  } catch {
    throw new LicenseFileError(
      'LICENSE_FILE_INVALID',
      `The license file ${source} is not a license file. Ask for the signed file again; it must not be edited or re-saved.`,
    );
  }
}

/** Verifies a license file at a path, without installing it. */
export async function verifyLicenseFile(
  source: string,
  options: LicenseVerificationOptions,
): Promise<OfflineLicenseCheck> {
  return verifyOfflineLicense(readFileObject(source), {
    verifier: new NodeEd25519LicenseVerifier(options.publicKey, options.keyId),
    companyId: options.companyId,
    asOf: options.asOf,
  });
}

function failureMessage(check: OfflineLicenseCheck, source: string): string {
  switch (check.failure) {
    case 'signature_invalid':
      return `The license file ${source} did not verify. It was edited, or it was signed with a different key. Install the file exactly as it was sent.`;
    case 'company_mismatch':
      return `The license file ${source} was issued for another company.`;
    case 'verifier_unavailable':
      return `The license file ${source} could not be checked on this machine.`;
    case 'malformed':
      return `The license file ${source} is not a complete license file.`;
    case 'not_active':
      return `The license in ${source} is ${check.status}. Install a license that is valid today.`;
    default:
      return `The license file ${source} is not valid.`;
  }
}

export interface InstallLicenseResult {
  readonly licenseFile: string;
  readonly check: OfflineLicenseCheck;
}

/**
 * Verifies a signed license file and places it in the data folder.
 *
 * Verification happens before anything is written, so a file that fails leaves
 * the installation exactly as it was.
 */
export async function installLicenseFile(
  source: string,
  options: LicenseVerificationOptions & { readonly root?: string; readonly layout?: DataLayout },
): Promise<InstallLicenseResult> {
  const layout = options.layout ?? layoutFor(options.root ?? '');
  const check = await verifyLicenseFile(source, options);

  if (!check.valid) {
    const code: LicenseFileErrorCode =
      check.failure === 'company_mismatch'
        ? 'LICENSE_FILE_WRONG_COMPANY'
        : check.failure === 'not_active'
          ? 'LICENSE_FILE_EXPIRED'
          : 'LICENSE_FILE_INVALID';
    throw new LicenseFileError(code, failureMessage(check, source));
  }

  fs.mkdirSync(path.dirname(layout.licenseFile), { recursive: true });
  const contents = fs.readFileSync(source, 'utf-8');
  fs.writeFileSync(layout.licenseFile, contents, { encoding: 'utf-8', mode: 0o600 });

  return { licenseFile: layout.licenseFile, check };
}

/**
 * The installed license, verified again on read.
 *
 * A file that has been edited on disk since install fails here exactly as it
 * would on a device that fetched it over the network.
 */
export async function readInstalledLicense(
  options: LicenseVerificationOptions & { readonly root?: string; readonly layout?: DataLayout },
): Promise<OfflineLicenseCheck> {
  const layout = options.layout ?? layoutFor(options.root ?? '');
  if (!fs.existsSync(layout.licenseFile)) {
    throw new LicenseFileError(
      'LICENSE_FILE_MISSING',
      `No license file is installed at ${layout.licenseFile}. Install the signed file he supplied.`,
    );
  }
  return verifyLicenseFile(layout.licenseFile, options);
}

/** True when an installation has a license file at all. */
export function hasInstalledLicense(options: { root?: string; layout?: DataLayout } = {}): boolean {
  const layout = options.layout ?? layoutFor(options.root ?? '');
  return fs.existsSync(layout.licenseFile);
}
