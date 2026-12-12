/**
 * What the domain needs from a cryptography implementation.
 *
 * Kept as an interface because the domain has to run in three shells: the
 * backend (Node's `crypto`), the desktop and Android apps (the same Node API
 * inside Tauri, WebCrypto elsewhere). The domain owns the *decisions* — what is
 * hashed, in what order, in which encoding — and the adapter owns the platform
 * calls. `packages/infrastructure/e-invoicing` supplies the Node implementation.
 *
 * The algorithms are fixed by ZATCA's security standard, not by taste: SHA-256,
 * ECDSA on secp256k1 with a 256-bit key. Two signature encodings are needed
 * because the XML signature carries DER and the QR carries IEEE P1363.
 */
export interface InvoiceCrypto {
  /** SHA-256 over the given bytes. */
  sha256(bytes: Uint8Array): Uint8Array;
  /**
   * ECDSA-SHA256 over the given bytes. DER (`der`) or r‖s (`p1363`).
   *
   * The bytes are the content, not a digest: ECDSA-SHA256 hashes them once
   * internally, which is the same digest ZATCA calls "the invoice hash". Passing
   * an already-computed digest here would hash it a second time and produce a
   * stamp nothing else can verify.
   */
  sign(bytes: Uint8Array, privateKeyPem: string, encoding: 'der' | 'p1363'): Uint8Array;
  /** Verifies an ECDSA-SHA256 signature over the given bytes. */
  verify(bytes: Uint8Array, signature: Uint8Array, publicKeyPem: string, encoding?: 'der' | 'p1363'): boolean;
  /** The public point as Base64 of the 64-byte uncompressed X‖Y form, for QR tag 8. */
  publicKeyRawBase64(privateKeyPem: string): string;
  /** The 64-byte uncompressed point for a public key. */
  publicKeyRawFromPem(publicKeyPem: string): Uint8Array;
  /** The SPKI public key of a certificate, as PEM, for verification. */
  publicKeyPemFromCertificate(certificateDerBase64: string): string;
}

/** A certificate as the signature block needs it. */
export interface SigningCertificate {
  /** Base64 DER of the stamping certificate. */
  readonly derBase64: string;
  /** Base64 DER of the chain above it, trust anchor last. */
  readonly chainDerBase64: readonly string[];
  /** Issuer distinguished name, RFC 4514 form. */
  readonly issuerDn: string;
  /** Serial number, hex without a prefix. */
  readonly serialHex: string;
  /** Base64 of the CA's signature over the certificate (QR tag 9). */
  readonly signatureBase64: string;
}

/** The key and certificate an invoice is stamped with. */
export interface SigningMaterial {
  readonly privateKeyPem: string;
  readonly certificate: SigningCertificate;
  /** Claimed signing time; defaults to the invoice's issue instant. */
  readonly signingTime?: string;
}
