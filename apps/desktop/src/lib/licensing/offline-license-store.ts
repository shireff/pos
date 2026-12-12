import {
  verifyOfflineLicense,
  type LicenseSignatureVerifier,
  type OfflineLicenseCheck,
  type OfflineLicenseFile,
} from '@packages/domain-billing';

/**
 * The license a desktop or Android install keeps on the device.
 *
 * Offline-first means the install has to run and sell with what it already
 * holds. When the license is fetched it is stored here; when the server is
 * unreachable, this file is what the app trusts — after checking its Ed25519
 * signature against the platform's public key and deriving expiry from its own
 * `validTo` against the device clock. No network, no scheduled job.
 */
const STORAGE_KEY = 'smart_retail_os_license';

/**
 * The platform's public key (raw 32-byte Ed25519, base64). It matches the dev key
 * the backend signs with when `LICENSE_SIGNING_PRIVATE_KEY` is unset; a
 * production build replaces it at build time with the deployed key.
 */
export const PLATFORM_LICENSE_PUBLIC_KEY =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_LICENSE_PUBLIC_KEY ??
  'phOJ/podVaXdt7Jfz7IDyFUYgkThwwwlKzzLybJCPtQ=';

export const PLATFORM_LICENSE_KEY_ID =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_LICENSE_KEY_ID ??
  'platform-license-key-1';

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A plain ArrayBuffer copy, which is what WebCrypto's BufferSource wants. */
function bufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** WebCrypto Ed25519, available in every current WebView and browser. */
export class WebCryptoLicenseVerifier implements LicenseSignatureVerifier {
  public readonly keyId = PLATFORM_LICENSE_KEY_ID;

  public constructor(private readonly publicKeyB64: string = PLATFORM_LICENSE_PUBLIC_KEY) {}

  public async verify(message: Uint8Array, signature: Uint8Array): Promise<boolean> {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw new Error('WebCrypto is unavailable in this runtime.');

    const key = await subtle.importKey(
      'raw',
      bufferOf(base64ToBytes(this.publicKeyB64)),
      { name: 'Ed25519' },
      false,
      ['verify'],
    );

    return subtle.verify('Ed25519', key, bufferOf(signature), bufferOf(message));
  }
}

export function saveOfflineLicense(file: OfflineLicenseFile): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(file));
}

export function loadOfflineLicense(): OfflineLicenseFile | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as OfflineLicenseFile;
  } catch {
    return null;
  }
}

export function clearOfflineLicense(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_KEY);
}

/** The local answer to "may this install sell right now", with no network. */
export async function checkStoredLicense(
  companyId: string | null,
  asOf: Date = new Date(),
): Promise<OfflineLicenseCheck> {
  return verifyOfflineLicense(loadOfflineLicense(), {
    verifier: new WebCryptoLicenseVerifier(),
    companyId: companyId ?? undefined,
    asOf,
  });
}
