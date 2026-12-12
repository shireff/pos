import { describe, it, expect, vi } from 'vitest';
import { License, type OfflineLicenseFile } from '@packages/domain-billing';
import {
  ApproveLicense,
  GetCompanyLicense,
  IssueLicense,
  PosRegistrationGuard,
  RequestLicense,
  RevokeLicense,
  SaleLicenseGuard,
  SuspendLicense,
  UpdateLicenseTerms,
} from './use-cases';
import type { LicenseRepository, PosTerminalRegistry } from './ports';

const NOW = new Date('2026-12-12T09:00:00.000Z');
const clock = { now: () => NOW };

function memoryRepo(seed: License[] = []): LicenseRepository & { rows: License[] } {
  const rows = [...seed];
  return {
    rows,
    findById: async (id) => rows.find((l) => l.id === id) ?? null,
    findByNumber: async (number) => rows.find((l) => l.licenseNumber === number) ?? null,
    findByCompany: async (companyId) => rows.filter((l) => l.companyId === companyId),
    findActiveByCompany: async (companyId) =>
      rows.find((l) => l.companyId === companyId && l.storedStatus === 'active') ?? null,
    findPendingByCompany: async (companyId) =>
      rows.find((l) => l.companyId === companyId && l.storedStatus === 'pending') ?? null,
    list: async () => rows,
    save: async (license) => {
      const index = rows.findIndex((l) => l.id === license.id);
      if (index >= 0) rows[index] = license;
      else rows.push(license);
    },
  };
}

const companies = {
  getCompany: async (companyId: string) => ({ id: companyId, name: 'Shireff Trading' }),
};

const terminals = (count: number, existing = false): PosTerminalRegistry => ({
  countActiveTerminals: async () => count,
  hasTerminal: async () => existing,
});

const signer = {
  keyId: 'test-key',
  sign: async (license: License, signedAt: Date): Promise<OfflineLicenseFile> => ({
    algorithm: 'ed25519',
    keyId: 'test-key',
    payload: {
      version: 1,
      licenseId: license.id,
      companyId: license.companyId,
      licenseNumber: license.licenseNumber,
      licenseName: license.licenseName,
      issuedBy: license.issuedBy,
      issuedAt: license.issuedAt,
      validFrom: license.validFrom,
      validTo: license.validTo,
      status: license.storedStatus,
      pointsOfSaleLimit: license.pointsOfSaleLimit,
      allowMultiplePos: license.allowMultiplePos,
      approvedAt: license.approvedAt,
      approvedBy: license.approvedBy,
      signedAt: signedAt.toISOString(),
    },
    signature: 'unsigned-in-test',
  }),
};

describe('RequestLicense', () => {
  it('creates a pending license from the company settings and nothing the caller says', async () => {
    const repo = memoryRepo();
    const useCase = new RequestLicense(repo, companies, clock);

    const { license, created } = await useCase.execute({ companyId: 'company-1', requestedBy: 'user-1' });

    expect(created).toBe(true);
    expect(license.storedStatus).toBe('pending');
    expect(license.licenseName).toBe('Shireff Trading');
    expect(license.approvedAt).toBeNull();
    expect(repo.rows).toHaveLength(1);
  });

  it('returns the pending license instead of stacking a second request', async () => {
    const repo = memoryRepo();
    const useCase = new RequestLicense(repo, companies, clock);

    const first = await useCase.execute({ companyId: 'company-1', requestedBy: 'user-1' });
    const second = await useCase.execute({ companyId: 'company-1', requestedBy: 'user-1' });

    expect(second.created).toBe(false);
    expect(second.license.id).toBe(first.license.id);
    expect(repo.rows).toHaveLength(1);
  });

  it('refuses a request when the company already sells under an active license', async () => {
    const active = License.issueActive({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      now: NOW,
    });
    const useCase = new RequestLicense(memoryRepo([active]), companies, clock);

    await expect(useCase.execute({ companyId: 'company-1', requestedBy: 'user-1' })).rejects.toMatchObject({
      code: 'LICENSE_ALREADY_ACTIVE',
    });
  });
});

describe('ApproveLicense', () => {
  it('activates a pending request and records who approved it', async () => {
    const pending = License.requestPending({
      companyId: 'company-1',
      companyName: 'Shireff Trading',
      requestedBy: 'user-1',
      now: NOW,
    });
    const repo = memoryRepo([pending]);
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const useCase = new ApproveLicense(repo, clock, audit);

    const approved = await useCase.execute({
      licenseId: pending.id,
      approvedBy: 'admin-1',
      licenseName: 'Nady Market',
      pointsOfSaleLimit: 3,
      allowMultiplePos: true,
    });

    expect(approved.storedStatus).toBe('active');
    expect(approved.approvedBy).toBe('admin-1');
    expect(approved.pointsOfSaleLimit).toBe(3);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'license_approved', actorId: 'admin-1' }),
    );
  });

  it('reinstates a suspended license through the same approval', async () => {
    const license = License.issueActive({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      now: NOW,
    });
    license.suspend({ by: 'admin-1', at: NOW, reason: 'unpaid' });
    const repo = memoryRepo([license]);

    const approved = await new ApproveLicense(repo, clock).execute({
      licenseId: license.id,
      approvedBy: 'admin-1',
    });

    expect(approved.storedStatus).toBe('active');
  });

  it('will not activate a second license while one is already active', async () => {
    const active = License.issueActive({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      now: NOW,
    });
    const pending = License.requestPending({
      companyId: 'company-1',
      companyName: 'Shireff Trading',
      requestedBy: 'user-1',
      now: NOW,
    });
    const useCase = new ApproveLicense(memoryRepo([active, pending]), clock);

    await expect(
      useCase.execute({ licenseId: pending.id, approvedBy: 'admin-1' }),
    ).rejects.toMatchObject({ code: 'LICENSE_ALREADY_ACTIVE' });
  });
});

describe('IssueLicense', () => {
  it('creates an active license directly', async () => {
    const repo = memoryRepo();
    const license = await new IssueLicense(repo, clock).execute({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      pointsOfSaleLimit: 2,
      allowMultiplePos: true,
    });

    expect(license.storedStatus).toBe('active');
    expect(license.pointsOfSaleLimit).toBe(2);
    expect(license.allowMultiplePos).toBe(true);
  });

  it('refuses a license number already in use', async () => {
    const existing = License.issueActive({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      now: NOW,
    });
    const repo = memoryRepo([existing]);

    await expect(
      new IssueLicense(repo, clock).execute({
        companyId: 'company-2',
        licenseName: 'Other',
        issuedBy: 'admin-1',
        licenseNumber: existing.licenseNumber,
      }),
    ).rejects.toMatchObject({ code: 'LICENSE_INVALID_TERMS' });
  });
});

describe('suspend, revoke and terms', () => {
  it('suspends an active license and revokes it terminally', async () => {
    const license = License.issueActive({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      now: NOW,
    });
    const repo = memoryRepo([license]);

    const suspended = await new SuspendLicense(repo, clock).execute({
      licenseId: license.id,
      by: 'admin-1',
      reason: 'unpaid',
    });
    expect(suspended.storedStatus).toBe('suspended');

    const revoked = await new RevokeLicense(repo, clock).execute({
      licenseId: license.id,
      by: 'admin-1',
      reason: 'fraud',
    });
    expect(revoked.storedStatus).toBe('revoked');
  });

  it('updates limits and validity', async () => {
    const license = License.issueActive({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      now: NOW,
    });
    const updated = await new UpdateLicenseTerms(memoryRepo([license]), clock).execute({
      licenseId: license.id,
      by: 'admin-1',
      patch: { pointsOfSaleLimit: 4, validTo: '2028-01-01T00:00:00.000Z' },
    });

    expect(updated.pointsOfSaleLimit).toBe(4);
    expect(updated.validTo).toBe('2028-01-01T00:00:00.000Z');
  });
});

describe('enforcement guards', () => {
  const active = (): License =>
    License.issueActive({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      now: NOW,
      pointsOfSaleLimit: 1,
      allowMultiplePos: false,
    });

  it('refuses a second POS terminal with a clear code', async () => {
    const guard = new PosRegistrationGuard(memoryRepo([active()]), terminals(1), clock);

    await expect(guard.assertCanRegister('company-1', 'fp-2')).rejects.toMatchObject({
      code: 'LICENSE_MULTIPLE_POS_NOT_ALLOWED',
      statusCode: 403,
    });
  });

  it('refuses a terminal over the limit', async () => {
    const license = active();
    license.updateTerms({ pointsOfSaleLimit: 2, allowMultiplePos: true }, NOW);
    const guard = new PosRegistrationGuard(memoryRepo([license]), terminals(2), clock);

    await expect(guard.assertCanRegister('company-1', 'fp-3')).rejects.toMatchObject({
      code: 'LICENSE_POS_LIMIT_EXCEEDED',
    });
  });

  it('lets an existing terminal through and refuses when there is no license', async () => {
    await expect(
      new PosRegistrationGuard(memoryRepo([active()]), terminals(1, true), clock).assertCanRegister(
        'company-1',
        'fp-1',
      ),
    ).resolves.toBeTruthy();

    await expect(
      new PosRegistrationGuard(memoryRepo(), terminals(0), clock).assertCanRegister('company-1', 'fp-1'),
    ).rejects.toMatchObject({ code: 'LICENSE_NOT_ACTIVE' });
  });

  it('blocks selling without an active license', async () => {
    await expect(new SaleLicenseGuard(memoryRepo(), clock).assertCanSell('company-1')).rejects.toMatchObject({
      code: 'LICENSE_NOT_ACTIVE',
      statusCode: 403,
    });

    await expect(
      new SaleLicenseGuard(memoryRepo([active()]), clock).assertCanSell('company-1'),
    ).resolves.toBeUndefined();
  });
});

describe('GetCompanyLicense', () => {
  it('returns the signed offline file only for an active license, and the resolved name', async () => {
    const license = License.issueActive({
      companyId: 'company-1',
      licenseName: 'Nady Market',
      issuedBy: 'admin-1',
      now: NOW,
    });
    const useCase = new GetCompanyLicense(memoryRepo([license]), companies, signer, clock);

    const result = await useCase.execute({ companyId: 'company-1' });
    expect(result.displayName).toBe('Nady Market');
    expect(result.offlineLicense?.keyId).toBe('test-key');
  });

  it('withholds the offline file while the request is only pending', async () => {
    const pending = License.requestPending({
      companyId: 'company-1',
      companyName: 'Shireff Trading',
      requestedBy: 'user-1',
      now: NOW,
    });
    const useCase = new GetCompanyLicense(memoryRepo([pending]), companies, signer, clock);

    const result = await useCase.execute({ companyId: 'company-1' });
    expect(result.displayName).toBe('Shireff Trading');
    expect(result.offlineLicense).toBeNull();
  });
});
