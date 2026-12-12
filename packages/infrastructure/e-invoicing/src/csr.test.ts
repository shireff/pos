/**
 * The CSR, checked by an independent parser.
 *
 * The test builds a CSR with the domain encoder, writes it out, and lets
 * OpenSSL read it: a CSR that only this code can parse is not a CSR ZATCA will
 * accept. The assertions are on what OpenSSL reports — subject, SAN, extensions
 * and the signature over the request — because that is what the portal
 * validates.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync, execSync } from 'child_process';
import { writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as crypto from 'crypto';
import { buildCsr, csrToPem, type CsrSubject } from '@packages/domain-e-invoicing';
import { generateStampingKeyPair } from './node-crypto';

const subject: CsrSubject = {
  country: 'SA',
  organization: 'Nady Market',
  organizationalUnit: 'Al Olaya',
  commonName: 'EGS-0001',
  vatNumber: '310975123400003',
  egsSerial: '1-SmartRetail|2-1.0|3-0001',
  registeredAddress: '1234 King Fahd Road, Riyadh',
  businessCategory: 'Retail',
  invoiceTypeFlags: '1100',
  templateName: 'PREZATCA-Code-Signing',
};

function build(): { der: Uint8Array; pem: string; directory: string } {
  const { privateKeyPem } = generateStampingKeyPair();
  const spki = crypto.createPublicKey(privateKeyPem).export({ type: 'spki', format: 'der' });
  const der = buildCsr(subject, new Uint8Array(spki), (info) =>
    crypto.sign('sha256', info, privateKeyPem),
  );
  const pem = csrToPem(der);
  const directory = mkdtempSync(join(tmpdir(), 'zatca-csr-'));
  writeFileSync(join(directory, 'request.csr'), pem);
  writeFileSync(join(directory, 'key.pem'), privateKeyPem);
  return { der, pem, directory };
}

describe('the CSR', () => {
  it('is a valid request that OpenSSL can read and verify', () => {
    const { directory, pem } = build();
    // `openssl req -verify` checks the proof-of-possession signature, and it
    // reports the result on stderr.
    const output = execSync(
      `openssl req -in ${JSON.stringify(join(directory, 'request.csr'))} -noout -verify -text 2>&1`,
      { encoding: 'utf8' },
    );
    expect(output).toContain('verify OK');
    expect(pem.startsWith('-----BEGIN CERTIFICATE REQUEST-----')).toBe(true);
  });

  it('carries the subject ZATCA asks for', () => {
    const { directory } = build();
    const output = execFileSync('openssl', ['req', '-in', join(directory, 'request.csr'), '-noout', '-subject'], {
      encoding: 'utf8',
    });
    expect(output).toContain('C = SA');
    expect(output).toContain('O = Nady Market');
    expect(output).toContain('OU = Al Olaya');
    expect(output).toContain('CN = EGS-0001');
  });

  it('carries the EGS identity and the address in the subjectAltName', () => {
    const { directory } = build();
    const output = execFileSync('openssl', ['req', '-in', join(directory, 'request.csr'), '-noout', '-text'], {
      encoding: 'utf8',
    });
    expect(output).toContain('1-SmartRetail|2-1.0|3-0001');
    expect(output).toContain('310975123400003');
    expect(output).toContain('1100');
    expect(output).toContain('1234 King Fahd Road, Riyadh');
    expect(output).toContain('Retail');
    // The SAN is a directory name, not a DNS entry: ZATCA's table says dirName.
    expect(output).toContain('DirName');
  });

  it('carries exactly the two extensions ZATCA’s own configuration requests', () => {
    const { directory } = build();
    const output = execFileSync('openssl', ['req', '-in', join(directory, 'request.csr'), '-noout', '-text'], {
      encoding: 'utf8',
    });
    expect(output).toContain('PREZATCA-Code-Signing');
    expect(output).toContain('Subject Alternative Name');
    // basicConstraints and keyUsage belong on the certificate the CA issues, not
    // on the request: ZATCA's OpenSSL template puts them in [v3_req], which the
    // CA applies, and its gateway refuses a request that carries them itself.
    expect(output).not.toContain('CA:FALSE');
    expect(output).not.toContain('Key Usage');
  });

  it('asks for the certificate template before the subject alternative name, as ZATCA’s config does', () => {
    const { directory } = build();
    const output = execFileSync('openssl', ['req', '-in', join(directory, 'request.csr'), '-noout', '-text'], {
      encoding: 'utf8',
    });
    expect(output.indexOf('1.3.6.1.4.1.311.20.2')).toBeLessThan(output.indexOf('Subject Alternative Name'));
  });

  it('names the production template when the tenant is going live', () => {
    const { privateKeyPem } = generateStampingKeyPair();
    const spki = crypto.createPublicKey(privateKeyPem).export({ type: 'spki', format: 'der' });
    const der = buildCsr({ ...subject, templateName: 'ZATCA-Code-Signing' }, new Uint8Array(spki), (info) =>
      crypto.sign('sha256', info, privateKeyPem),
    );
    const directory = mkdtempSync(join(tmpdir(), 'zatca-csr-prod-'));
    writeFileSync(join(directory, 'request.csr'), csrToPem(der));
    const output = execFileSync('openssl', ['req', '-in', join(directory, 'request.csr'), '-noout', '-text'], {
      encoding: 'utf8',
    });
    expect(output).toContain('ZATCA-Code-Signing');
    expect(output).not.toContain('PREZATCA');
  });
});
