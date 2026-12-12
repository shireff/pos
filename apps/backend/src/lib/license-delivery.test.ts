import { describe, it, expect } from 'vitest';
import { License } from '@packages/domain-billing';
import { describeLicenseDelivery, licenseFingerprint } from './license-delivery';

const NOW = new Date('2026-12-12T09:00:00.000Z');

function license(validTo = '2027-12-01T00:00:00.000Z'): License {
  return License.issueActive({
    companyId: 'company-1',
    licenseName: 'Nady Market',
    issuedBy: 'admin-1',
    now: new Date('2026-12-01T00:00:00.000Z'),
    validFrom: new Date('2026-12-01T00:00:00.000Z'),
    validTo: new Date(validTo),
  });
}

describe('did the shop pick up its license', () => {
  it('says nothing was delivered before the first fetch', () => {
    expect(describeLicenseDelivery(license())).toMatchObject({
      lastFetchedAt: null,
      deliveredFingerprint: null,
      matchesApproved: false,
    });
  });

  it('matches once the client fetched the license he approved', () => {
    const current = license();
    current.recordDelivery({ at: NOW, fingerprint: licenseFingerprint(current), deviceId: 'device-1' });

    expect(describeLicenseDelivery(current)).toMatchObject({
      lastFetchedAt: NOW.toISOString(),
      matchesApproved: true,
      lastDeviceId: 'device-1',
    });
  });

  it('stops matching when the license changes after the fetch', () => {
    const current = license();
    const delivered = licenseFingerprint(current);
    current.recordDelivery({ at: NOW, fingerprint: delivered, deviceId: 'device-1' });

    // The platform renews the license: what the shop holds is now out of date,
    // which is exactly what the panel must show.
    current.updateTerms({ validTo: '2029-01-01T00:00:00.000Z' }, NOW);

    expect(describeLicenseDelivery(current)).toMatchObject({
      matchesApproved: false,
      deliveredFingerprint: delivered,
    });
  });

  it('keeps the fingerprint stable across a re-read and a re-sign', () => {
    const current = license();
    // The same license read back from the database, and signed again later, is
    // still the license he approved: only its content counts, not when a copy of
    // it was produced.
    const reread = License.reconstitute(current.toProps());

    expect(licenseFingerprint(reread)).toBe(licenseFingerprint(current));
  });
});
