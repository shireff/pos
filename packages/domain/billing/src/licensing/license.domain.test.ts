import { describe, it, expect } from 'vitest';
import { License } from './license.entity';
import { evaluatePosRegistration, evaluateSellAccess, resolveTenantDisplayName } from './license-entitlement';
import { deriveLicenseStatus } from './license-status';

const NOW = new Date('2026-12-12T09:00:00.000Z');

function activeLicense(
  overrides: { validTo?: Date; pointsOfSaleLimit?: number; allowMultiplePos?: boolean } = {},
): License {
  return License.issueActive({
    companyId: 'company-1',
    licenseName: 'Nady Market',
    issuedBy: 'admin-1',
    now: NOW,
    // A license can legitimately be past its end date; its window still has to
    // be a window, so validFrom moves back with validTo.
    validFrom: new Date('2025-01-01T00:00:00.000Z'),
    validTo: overrides.validTo ?? new Date('2027-12-12T09:00:00.000Z'),
    pointsOfSaleLimit: overrides.pointsOfSaleLimit ?? 1,
    allowMultiplePos: overrides.allowMultiplePos ?? false,
  });
}

describe('License', () => {
  it('starts a tenant request as pending with platform-owned fields set from defaults', () => {
    const license = License.requestPending({
      companyId: 'company-1',
      companyName: 'Shireff Trading',
      requestedBy: 'user-1',
      now: NOW,
    });

    expect(license.storedStatus).toBe('pending');
    expect(license.approvedAt).toBeNull();
    expect(license.approvedBy).toBeNull();
    expect(license.licenseName).toBe('Shireff Trading');
    expect(license.pointsOfSaleLimit).toBe(1);
    expect(license.allowMultiplePos).toBe(false);
    expect(license.licenseNumber).toMatch(/^LIC-2026-[A-Z0-9]{8}$/);
  });

  it('issues directly as active, with approval fields filled from the issuer', () => {
    const license = activeLicense();

    expect(license.storedStatus).toBe('active');
    expect(license.approvedBy).toBe('admin-1');
    expect(license.approvedAt).toBe(NOW.toISOString());
  });

  it('turns a pending request active on approval and takes the approved name', () => {
    const license = License.requestPending({
      companyId: 'company-1',
      companyName: 'Shireff Trading',
      requestedBy: 'user-1',
      now: NOW,
    });

    license.approve({ approvedBy: 'admin-1', at: NOW, licenseName: 'Nady Market' });

    expect(license.storedStatus).toBe('active');
    expect(license.licenseName).toBe('Nady Market');
    expect(license.approvedBy).toBe('admin-1');
  });

  it('refuses to approve a license without a name', () => {
    const license = License.requestPending({
      companyId: 'company-1',
      companyName: '',
      requestedBy: 'user-1',
      now: NOW,
    });

    expect(() => license.approve({ approvedBy: 'admin-1', at: NOW })).toThrowError(
      /name before it can be approved/,
    );
  });

  it('derives expired from validTo with no job and no stored write', () => {
    const license = activeLicense({ validTo: new Date('2026-12-01T00:00:00.000Z') });

    expect(license.storedStatus).toBe('active');
    expect(license.statusAt(NOW)).toBe('expired');
    expect(license.isActiveAt(NOW)).toBe(false);
  });

  it('keeps administrative states above the calendar', () => {
    const suspended = activeLicense();
    suspended.suspend({ by: 'admin-1', at: NOW, reason: 'unpaid' });
    expect(suspended.statusAt(new Date('2030-01-01T00:00:00.000Z'))).toBe('suspended');

    const revoked = activeLicense();
    revoked.revoke({ by: 'admin-1', at: NOW, reason: 'fraud' });
    expect(revoked.statusAt(new Date('2030-01-01T00:00:00.000Z'))).toBe('revoked');
    expect(() => revoked.suspend({ by: 'admin-1', at: NOW, reason: 'x' })).toThrowError(/revoked/);
  });

  it('reads an active license whose window has not opened yet as pending', () => {
    const license = License.issueActive({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      now: NOW,
      validFrom: new Date('2027-01-01T00:00:00.000Z'),
      validTo: new Date('2028-01-01T00:00:00.000Z'),
    });

    expect(license.statusAt(NOW)).toBe('pending');
  });

  it('rejects a validity window that ends before it starts', () => {
    expect(() =>
      License.issueActive({
        companyId: 'company-1',
        licenseName: 'Nady Market',
        issuedBy: 'admin-1',
        now: NOW,
        validFrom: new Date('2027-01-01T00:00:00.000Z'),
        validTo: new Date('2026-01-01T00:00:00.000Z'),
      }),
    ).toThrowError(/validTo/);
  });

  it('rejects a POS limit below one', () => {
    expect(() => activeLicense({ pointsOfSaleLimit: 0 })).toThrowError(/pointsOfSaleLimit/);
  });
});

describe('license enforcement', () => {
  it('lets only an active license sell', () => {
    expect(evaluateSellAccess(activeLicense(), NOW).allowed).toBe(true);

    const pending = License.requestPending({
      companyId: 'company-1',
      companyName: 'Shireff Trading',
      requestedBy: 'user-1',
      now: NOW,
    });
    expect(evaluateSellAccess(pending, NOW)).toMatchObject({ allowed: false, code: 'LICENSE_NOT_ACTIVE' });
    expect(evaluateSellAccess(null, NOW)).toMatchObject({ allowed: false, status: 'none' });
  });

  it('refuses a second POS terminal when the license allows one', () => {
    const decision = evaluatePosRegistration({
      license: activeLicense({ pointsOfSaleLimit: 5, allowMultiplePos: false }),
      activePosTerminals: 1,
      isExistingTerminal: false,
      asOf: NOW,
    });

    expect(decision).toMatchObject({ allowed: false, code: 'LICENSE_MULTIPLE_POS_NOT_ALLOWED' });
  });

  it('refuses a terminal over pointsOfSaleLimit', () => {
    const decision = evaluatePosRegistration({
      license: activeLicense({ pointsOfSaleLimit: 2, allowMultiplePos: true }),
      activePosTerminals: 2,
      isExistingTerminal: false,
      asOf: NOW,
    });

    expect(decision).toMatchObject({ allowed: false, code: 'LICENSE_POS_LIMIT_EXCEEDED' });
  });

  it('lets an existing terminal re-register without consuming a seat', () => {
    const decision = evaluatePosRegistration({
      license: activeLicense({ pointsOfSaleLimit: 1, allowMultiplePos: false }),
      activePosTerminals: 1,
      isExistingTerminal: true,
      asOf: NOW,
    });

    expect(decision.allowed).toBe(true);
  });

  it('registers freely with no license: selling is what the license gates', () => {
    expect(
      evaluatePosRegistration({ license: null, activePosTerminals: 7, isExistingTerminal: false, asOf: NOW }),
    ).toMatchObject({ allowed: true, code: null, status: 'none' });
  });

  it('still applies the limit of a license that is not active', () => {
    const expired = activeLicense({ validTo: new Date('2026-01-01T00:00:00.000Z') });
    expect(
      evaluatePosRegistration({ license: expired, activePosTerminals: 1, isExistingTerminal: false, asOf: NOW }),
    ).toMatchObject({ allowed: false, code: 'LICENSE_MULTIPLE_POS_NOT_ALLOWED', status: 'expired' });
  });
});

describe('tenant display name', () => {
  it('uses the company name until a license is active', () => {
    const pending = License.requestPending({
      companyId: 'company-1',
      companyName: 'Shireff Trading',
      requestedBy: 'user-1',
      now: NOW,
    });

    expect(resolveTenantDisplayName({ companyName: 'Shireff Trading', license: pending }, NOW)).toBe(
      'Shireff Trading',
    );
    expect(resolveTenantDisplayName({ companyName: 'Shireff Trading', license: null }, NOW)).toBe(
      'Shireff Trading',
    );
  });

  it('uses the license name once active, and falls back when it expires', () => {
    const license = activeLicense();
    expect(resolveTenantDisplayName({ companyName: 'Shireff Trading', license }, NOW)).toBe('Nady Market');

    const later = new Date('2028-06-01T00:00:00.000Z');
    expect(resolveTenantDisplayName({ companyName: 'Shireff Trading', license }, later)).toBe(
      'Shireff Trading',
    );
  });
});

describe('deriveLicenseStatus', () => {
  it('matches the entity rule for every stored status', () => {
    const from = '2026-01-01T00:00:00.000Z';
    const to = '2027-01-01T00:00:00.000Z';

    expect(deriveLicenseStatus('pending', from, to, NOW)).toBe('pending');
    expect(deriveLicenseStatus('active', from, to, NOW)).toBe('active');
    expect(deriveLicenseStatus('active', from, to, new Date('2028-01-01T00:00:00.000Z'))).toBe('expired');
    expect(deriveLicenseStatus('suspended', from, to, new Date('2028-01-01T00:00:00.000Z'))).toBe('suspended');
    expect(deriveLicenseStatus('revoked', from, to, new Date('2028-01-01T00:00:00.000Z'))).toBe('revoked');
  });
});
