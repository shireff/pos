/**
 * The Node/WebView implementation of the domain's `InvoiceCrypto` port.
 *
 * Everything here is Node's built-in `crypto`: no signing service, no per-invoice
 * API, no SDK that bills (docs/Zatca.md §7). The same module runs in the backend
 * process, inside Tauri's Node side and inside the Android WebView bundle.
 */
import * as crypto from 'crypto';
import type { InvoiceCrypto, SigningCertificate, SigningMaterial } from '@packages/domain-e-invoicing';
import { certificateSignature } from '@packages/domain-e-invoicing';

/** secp256k1, as ZATCA's security standard and its own SDK require. */
const CURVE = 'secp256k1';

export class NodeInvoiceCrypto implements InvoiceCrypto {
  public sha256(bytes: Uint8Array): Uint8Array {
    return crypto.createHash('sha256').update(bytes).digest();
  }

  public sign(bytes: Uint8Array, privateKeyPem: string, encoding: 'der' | 'p1363'): Uint8Array {
    return crypto.sign('sha256', bytes, {
      key: privateKeyPem,
      dsaEncoding: encoding === 'p1363' ? 'ieee-p1363' : 'der',
    });
  }

  public verify(
    bytes: Uint8Array,
    signature: Uint8Array,
    publicKeyPem: string,
    encoding: 'der' | 'p1363' = 'der',
  ): boolean {
    try {
      return crypto.verify(
        'sha256',
        bytes,
        { key: publicKeyPem, dsaEncoding: encoding === 'p1363' ? 'ieee-p1363' : 'der' },
        signature,
      );
    } catch {
      return false;
    }
  }

  public publicKeyRawBase64(privateKeyPem: string): string {
    return Buffer.from(this.publicKeyRawFromPem(privateKeyPem)).toString('base64');
  }

  public publicKeyRawFromPem(publicKeyPem: string): Uint8Array {
    // Accepts a private or a public key: the QR needs the point either way.
    const der = crypto.createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
    // The last 65 bytes of an EC SPKI are the uncompressed point 04‖X‖Y; the QR
    // carries the 64 bytes after the 0x04 prefix.
    const point = der.subarray(der.length - 65);
    if (point[0] !== 0x04) throw new Error('publicKeyRawFromPem: the key is not an uncompressed EC point');
    return point.subarray(1);
  }

  public publicKeyPemFromCertificate(certificateDerBase64: string): string {
    const certificate = new crypto.X509Certificate(Buffer.from(certificateDerBase64, 'base64'));
    return certificate.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  }
}

/** A fresh stamping key pair, PKCS#8 PEM for the private half. */
export function generateStampingKeyPair(): { privateKeyPem: string; publicKeyPem: string } {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: CURVE });
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

/**
 * Describes an issued certificate for the signature block.
 *
 * Node's `X509Certificate` gives the issuer, the serial and the validity; the
 * CA's signature over the certificate (QR tag 9) comes from reading the outer
 * DER sequence, which is the one field Node does not expose.
 */
export function describeCertificate(
  certificateDerBase64: string,
  chainDerBase64: readonly string[] = [],
): SigningCertificate {
  const der = Buffer.from(certificateDerBase64, 'base64');
  const certificate = new crypto.X509Certificate(der);
  // RFC 4514 uses ", " between RDNs; Node reports one per line.
  const issuerDn = certificate.issuer.split('\n').join(', ');
  return {
    derBase64: certificateDerBase64,
    chainDerBase64,
    issuerDn,
    serialHex: certificate.serialNumber.toLowerCase(),
    signatureBase64: Buffer.from(certificateSignature(new Uint8Array(der))).toString('base64'),
  };
}

/**
 * The VAT number the certificate is bound to.
 *
 * ZATCA binds a CSID to a taxpayer by putting the VAT registration number in the
 * certificate's subject alternative name, in the `UID` field of a `dirName`. It
 * is the same number the invoices must carry, which is why the compliance check
 * can compare the two and ZATCA rejects a document where they differ.
 *
 * Returns null when the certificate carries no VAT number at all: that is a
 * finding, not a pass, and the caller says so rather than guessing one.
 */
export function vatNumberFromCertificate(certificateDerBase64: string): string | null {
  const der = Buffer.from(certificateDerBase64, 'base64');
  const certificate = new crypto.X509Certificate(der);
  const haystack = `${certificate.subjectAltName ?? ''}\n${certificate.subject ?? ''}`;
  // A Saudi VAT number is 15 digits: it starts with 3, and ends with 3.
  const match = haystack.match(/UID=?(3\d{13}3)/i) ?? haystack.match(/(?:^|\D)(3\d{13}3)(?:\D|$)/);
  return match ? match[1] : null;
}

/** Builds the signing material an invoice is stamped with. */
export function signingMaterialFrom(
  privateKeyPem: string,
  certificateDerBase64: string,
  chainDerBase64: readonly string[] = [],
): SigningMaterial {
  return {
    privateKeyPem,
    certificate: describeCertificate(certificateDerBase64, chainDerBase64),
  };
}
