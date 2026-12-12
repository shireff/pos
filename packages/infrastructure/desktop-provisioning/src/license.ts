import * as crypto from 'crypto';
import * as fs from 'fs';
import { ProvisioningError } from './errors';
import {
  verifyOfflineLicense,
  type LicenseSignatureVerifier,
  type OfflineLicenseCheck,
  type OfflineLicenseFile,
} from '@packages/domain-billing';
import type { DataLayout } from './paths';

export const LICENSE_FILE_NAME = 'license.json';
export const LICENSE_PUBLIC_KEY_ENV = 'SMART_RETAIL_LICENSE_PUBLIC_KEY';
export const LICENSE_KEY_ID_ENV = 'SMART_RETAIL_LICENSE_KEY_ID';

/** SPKI prefix that turns a raw 32-byte Ed25519 key into a DER public key. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export interface PlatformLicenseKey {
  readonly keyId: string;
  readonly publicKeyB64: string;
}

/**
 * The platform's licence public key.
 *
 * Only the public key is needed to accept a licence file, and only the public key
 * is shipped: a shop that can verify cannot mint. It comes from the build that
 * produced the installer, never from the licence file itself, so a file cannot
 * bring its own key.
 */
export function readPlatformLicenseKey(env: NodeJS.ProcessEnv = process.env): PlatformLicenseKey | null {
  const publicKeyB64 = env[LICENSE_PUBLIC_KEY_ENV]?.trim();
  if (!publicKeyB64) return null;
  const raw = Buffer.from(publicKeyB64, 'base64');
  if (raw.length !== 32) {
    throw new ProvisioningError(
      'LICENSE_KEY_INVALID',
      `${LICENSE_PUBLIC_KEY_ENV} must be a base64 raw Ed25519 public key (32 bytes).`,
    );
  }
  return {
    keyId: env[LICENSE_KEY_ID_ENV]?.trim() || 'platform-license-key-1',
    publicKeyB64,
  };
}

/** Ed25519 verification with Node's own crypto: no service, no dependency. */
export class NodeLicenseSignatureVerifier implements LicenseSignatureVerifier {
  public readonly keyId: string;
  private readonly publicKey: crypto.KeyObject;

  public constructor(key: PlatformLicenseKey) {
    this.keyId = key.keyId;
    this.publicKey = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(key.publicKeyB64, 'base64')]),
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

export function licensePath(layout: DataLayout): string {
  return `${layout.configDir}/license.json`;
}

export interface InstallLicenseOptions {
  readonly layout: DataLayout;
  readonly licensePath: string;
  readonly env?: NodeJS.ProcessEnv;
  /** Replace an existing licence file. Renewal is deliberate, never automatic. */
  readonly replace?: boolean;
  readonly asOf?: Date;
}

export interface InstallLicenseResult {
  readonly installed: boolean;
  readonly keptExisting: boolean;
  readonly path: string;
  readonly check: OfflineLicenseCheck;
}

/**
 * Installs the signed licence file that came with the machine.
 *
 * The file is verified against the platform public key before it is written and
 * is never modified afterwards: a shop with no internet must be able to sell from
 * day one, and the file it sells under is the one the platform signed. A file that
 * fails verification is refused and nothing is written; an existing licence is
 * kept on upgrade unless replacement is asked for explicitly.
 */
export async function installOfflineLicense(
  options: InstallLicenseOptions,
): Promise<InstallLicenseResult> {
  const key = readPlatformLicenseKey(options.env ?? process.env);
  if (!key) {
    throw new ProvisioningError(
      'LICENSE_KEY_INVALID',
      `A licence file was supplied but no platform public key is configured (${LICENSE_PUBLIC_KEY_ENV}). The installer is incomplete; reinstall it.`,
    );
  }

  let file: OfflineLicenseFile;
  try {
    file = JSON.parse(fs.readFileSync(options.licensePath, 'utf-8')) as OfflineLicenseFile;
  } catch (error) {
    throw new ProvisioningError(
      'LICENSE_INVALID',
      `The licence file ${options.licensePath} is not readable JSON.`,
      error instanceof Error ? error.message : String(error),
    );
  }

  const check = await verifyOfflineLicense(file, {
    verifier: new NodeLicenseSignatureVerifier(key),
    asOf: options.asOf ?? new Date(),
  });

  if (!check.valid && check.failure === 'signature_invalid') {
    throw new ProvisioningError(
      'LICENSE_INVALID',
      `The licence file ${options.licensePath} is not signed by the platform key (${key.keyId}). Nothing was installed.`,
    );
  }
  if (check.failure === 'malformed') {
    throw new ProvisioningError(
      'LICENSE_INVALID',
      `The licence file ${options.licensePath} is not a valid offline licence. Nothing was installed.`,
    );
  }

  const target = licensePath(options.layout);
  if (fs.existsSync(target) && !options.replace) {
    const existing = JSON.parse(fs.readFileSync(target, 'utf-8')) as OfflineLicenseFile;
    const existingCheck = await verifyOfflineLicense(existing, {
      verifier: new NodeLicenseSignatureVerifier(key),
      asOf: options.asOf ?? new Date(),
    });
    if (existingCheck.valid) {
      return { installed: false, keptExisting: true, path: target, check: existingCheck };
    }
  }

  fs.mkdirSync(options.layout.configDir, { recursive: true });
  // Copied byte for byte: re-serialising could reorder the payload and break the
  // signature the platform produced.
  fs.copyFileSync(options.licensePath, target);
  fs.chmodSync(target, 0o600);
  return { installed: true, keptExisting: false, path: target, check };
}

/** Reads and verifies the licence already on the machine, for diagnostics. */
export async function inspectInstalledLicense(
  layout: DataLayout,
  env: NodeJS.ProcessEnv = process.env,
): Promise<OfflineLicenseCheck | null> {
  const target = licensePath(layout);
  if (!fs.existsSync(target)) return null;
  const key = readPlatformLicenseKey(env);
  if (!key) return null;
  const file = JSON.parse(fs.readFileSync(target, 'utf-8')) as OfflineLicenseFile;
  return verifyOfflineLicense(file, { verifier: new NodeLicenseSignatureVerifier(key) });
}
