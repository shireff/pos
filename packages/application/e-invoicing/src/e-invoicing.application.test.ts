/**
 * The rules, with the database, the network and the clock taken out.
 *
 * What is being proven here is what a shop feels: a sale records an invoice even
 * with no network, a rejected invoice stops retrying and stays visible, the
 * platform alone can switch the integration on, and a branch that changed its VAT
 * number cannot keep stamping with the old certificate.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import {
  ZERO_PREVIOUS_INVOICE_HASH,
  type InvoiceCrypto,
  type SigningMaterial,
  type ZatcaSettings,
} from '@packages/domain-e-invoicing';
import {
  EnableForBranch,
  GenerateCsr,
  ListBranchStatus,
  RecordInvoiceForSale,
  RequestComplianceCsid,
  RequestProductionCsid,
  RunComplianceCheck,
  SendUnsent,
  SubmitInvoice,
  UpdateBranchSettings,
  ZatcaError,
  type StoredCertificate,
  type StoredInvoice,
  type SubmissionPatch,
  type ZatcaDeps,
} from './index';

/** A stand-in for node:crypto: the rules under test do not depend on real signatures. */
const crypto: InvoiceCrypto = {
  sha256: (bytes) => {
    // Deterministic, not cryptographic: only equality between hashes matters here.
    let hash = 0;
    for (const byte of bytes) hash = (hash * 31 + byte) >>> 0;
    return Uint8Array.from([hash & 0xff, (hash >>> 8) & 0xff, (hash >>> 16) & 0xff, (hash >>> 24) & 0xff]);
  },
  sign: () => Uint8Array.of(1, 2, 3),
  verify: () => true,
  publicKeyRawBase64: () => 'AAAA',
  publicKeyRawFromPem: () => Uint8Array.of(0),
  publicKeyPemFromCertificate: () => 'pem',
};

const seller = {
  name: 'Nady Market',
  vatNumber: '310975123400003',
  nationalAddress: {
    buildingNumber: '1234',
    streetName: 'King Fahd Road',
    district: 'Al Olaya',
    city: 'Riyadh',
    postalCode: '12211',
    countryCode: 'SA',
  },
};

class FakeStore {
  public settings = new Map<string, ZatcaSettings>();
  public certificates: StoredCertificate[] = [];
  public invoices: StoredInvoice[] = [];
  private counters = new Map<string, number>();

  public deps(gateway: Partial<ZatcaDeps['gateway']> = {}): ZatcaDeps {
    const now = new Date('2026-12-12T10:00:00Z');
    let sequence = 0;
    return {
      settings: {
        findByBranch: async (companyId, branchId) => this.settings.get(`${companyId}:${branchId}`) ?? null,
        listByCompany: async (companyId) =>
          [...this.settings.values()].filter((settings) => settings.companyId === companyId),
        save: async (settings) => {
          this.settings.set(`${settings.companyId}:${settings.branchId}`, settings);
        },
      },
      certificates: {
        findActive: async (branchId) =>
          this.certificates.find((certificate) => certificate.branchId === branchId && certificate.kind === 'production') ??
          this.certificates.find((certificate) => certificate.branchId === branchId && certificate.kind === 'compliance') ??
          null,
        findByKind: async (branchId, kind) =>
          this.certificates.find((certificate) => certificate.branchId === branchId && certificate.kind === kind) ?? null,
        save: async (certificate) => {
          this.certificates = this.certificates.filter(
            (existing) => !(existing.branchId === certificate.branchId && existing.kind === certificate.kind),
          );
          this.certificates.push(certificate);
        },
      },
      invoices: {
        create: async (invoice) => {
          this.invoices.push(invoice);
        },
        findById: async (id) => this.invoices.find((invoice) => invoice.id === id) ?? null,
        findByOrder: async (orderId) => this.invoices.find((invoice) => invoice.orderId === orderId) ?? null,
        findDue: async (branchId, at, limit) =>
          this.invoices
            .filter((invoice) => invoice.branchId === branchId && invoice.state === 'queued')
            .slice(0, limit),
        findUnsent: async (branchId) =>
          this.invoices.filter((invoice) => invoice.branchId === branchId && invoice.state !== 'sent'),
        list: async (companyId, filter) =>
          this.invoices.filter(
            (invoice) =>
              invoice.companyId === companyId &&
              (filter?.branchId === undefined || invoice.branchId === filter.branchId) &&
              (filter?.state === undefined || invoice.state === filter.state),
          ),
        updateSubmission: async (id, patch: SubmissionPatch) => {
          this.invoices = this.invoices.map((invoice) => (invoice.id === id ? { ...invoice, ...patch } : invoice));
        },
        allocateCounter: async (branchId) => {
          const next = (this.counters.get(branchId) ?? 0) + 1;
          this.counters.set(branchId, next);
          return next;
        },
        lastAcceptedHash: async (branchId) => {
          const accepted = this.invoices.filter((invoice) => invoice.branchId === branchId && invoice.state === 'sent');
          return accepted.at(-1)?.invoiceHash ?? null;
        },
      },
      gateway: {
        requestComplianceCsid: async () => ({ requestId: 'req-1', binarySecurityToken: 'QUFBQQ==', secret: 'secretA' }),
        requestProductionCsid: async () => ({ requestId: 'req-2', binarySecurityToken: 'QkJCQg==', secret: 'secretB' }),
        checkCompliance: async () => ({ status: 200, validationResults: { status: 'PASS' } }),
        submit: async () => ({ status: 200, reported: true, reportingStatus: { status: 'REPORTED' } }),
        ...gateway,
      },
      keys: {
        generate: async () => ({ privateKeyPem: 'key', publicKeyPem: 'pub' }),
        read: async () => 'key',
        saveCsr: async () => undefined,
        readCsr: async () => 'csr',
      },
      materials: {
        describe: (certificate, privateKeyPem): SigningMaterial => ({
          privateKeyPem,
          certificate: {
            derBase64: certificate.certificateDerBase64,
            chainDerBase64: [],
            issuerDn: 'CN=ZATCA Test CA',
            serialHex: '01',
            signatureBase64: 'sig',
          },
        }),
      },
      clock: { now: () => now },
      ids: { next: () => `id-${++sequence}` },
      crypto,
      solution: { name: 'SmartRetail', modelVersion: '1.0' },
    };
  }
}

const sale = {
  companyId: 'cmp-1',
  branchId: 'br-1',
  orderId: 'order-1',
  invoiceNumber: 'INV-1',
  issuedAt: '2026-12-12T10:00:00Z',
  lines: [
    { id: '1', name: 'Coffee', quantity: 1, unitPriceHalalas: 10000, lineExtensionHalalas: 10000, vatRate: 15, vatHalalas: 1500, taxCategory: 'S' as const },
  ],
  totals: { taxExclusiveHalalas: 10000, taxHalalas: 1500, taxInclusiveHalalas: 11500, payableHalalas: 11500 },
};

let store: FakeStore;

beforeEach(() => {
  store = new FakeStore();
});

async function onboard(deps: ZatcaDeps): Promise<void> {
  await new GenerateCsr(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
  await new RequestComplianceCsid(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', otp: '123456' });
  await new RunComplianceCheck(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
  await new RequestProductionCsid(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
}

describe('the platform switch', () => {
  it('is written per branch, with the acting admin recorded', async () => {
    const deps = store.deps();
    const settings = await new EnableForBranch(deps).execute({
      companyId: 'cmp-1',
      branchId: 'br-1',
      enabled: true,
      actorId: 'admin-1',
      branchName: 'Al Olaya',
      seller,
    });
    expect(settings.enabled).toBe(true);
    expect(settings.enabledBy).toBe('admin-1');
    expect(settings.environment).toBe('simulation');
    expect(settings.onboarding).toBe('not-started');
    expect(settings.egsSerial).toContain('1-SmartRetail|2-1.0|3-br-1');
  });

  it('refuses an environment that is not one of the two', async () => {
    const deps = store.deps();
    await expect(
      new EnableForBranch(deps).execute({
        companyId: 'cmp-1',
        branchId: 'br-1',
        enabled: true,
        environment: 'staging' as never,
        actorId: 'admin-1',
        branchName: 'Al Olaya',
        seller,
      }),
    ).rejects.toThrow(/Unknown environment/);
  });

  it('enables one branch without touching another', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    expect(await deps.settings.findByBranch('cmp-1', 'br-2')).toBeNull();
  });
});

describe('the tenant configuration', () => {
  it('is refused entirely when the platform has not enabled the branch', async () => {
    const deps = store.deps();
    await expect(
      new UpdateBranchSettings(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', vatNumber: '310975123400003', companyName: 'Nady', branchName: 'A', nationalAddress: seller.nationalAddress, actorId: 'u1' }),
    ).rejects.toThrow(ZatcaError);
  });

  it('refuses a VAT number that is not 15 digits starting and ending with 3', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await expect(
      new UpdateBranchSettings(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', vatNumber: '12345', companyName: 'Nady', branchName: 'A', nationalAddress: seller.nationalAddress, actorId: 'u1' }),
    ).rejects.toThrow(/15 digits/);
  });

  it('sends a branch back to the start when its VAT number changes', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await onboard(deps);
    expect((await deps.settings.findByBranch('cmp-1', 'br-1'))?.onboarding).toBe('production-issued');

    const updated = await new UpdateBranchSettings(deps).execute({
      companyId: 'cmp-1',
      branchId: 'br-1',
      vatNumber: '311111111100003',
      companyName: 'Nady Market',
      branchName: 'Al Olaya',
      nationalAddress: seller.nationalAddress,
      actorId: 'u1',
    });
    // The certificate names the old VAT number, so it cannot be used again.
    expect(updated.onboarding).toBe('not-started');
  });
});

describe('onboarding', () => {
  it('runs in order and refuses to skip a step', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });

    await expect(new RequestProductionCsid(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' })).rejects.toThrow(
      /needs the branch to have reached/,
    );

    await onboard(deps);
    expect((await deps.settings.findByBranch('cmp-1', 'br-1'))?.onboarding).toBe('production-issued');
    expect(store.certificates.map((certificate) => certificate.kind)).toEqual(['compliance', 'production']);
  });

  it('can resume after the CSR without asking for a new one', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await new GenerateCsr(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
    // The shop closes for the night; the OTP arrives tomorrow.
    const certificate = await new RequestComplianceCsid(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', otp: '654321' });
    expect(certificate.kind).toBe('compliance');
  });

  it('refuses an OTP that is not the portal code', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await new GenerateCsr(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
    await expect(new RequestComplianceCsid(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', otp: 'abc' })).rejects.toThrow(
      /numeric/,
    );
  });

  it('shows the master panel which branch cannot submit yet', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-2', enabled: true, actorId: 'admin-1', branchName: 'B', seller });
    await onboard(deps);

    const status = await new ListBranchStatus(deps).execute({ companyId: 'cmp-1' });
    expect(status.map((branch) => [branch.branchId, branch.live, branch.onboarding])).toEqual([
      ['br-1', true, 'production-issued'],
      ['br-2', false, 'not-started'],
    ]);
  });
});

describe('recording an invoice for a sale', () => {
  it('records nothing, and does not throw, when the branch is not ready', async () => {
    const deps = store.deps();
    const outcome = await new RecordInvoiceForSale(deps).execute(sale);
    expect(outcome.recorded).toBe(false);
    if (outcome.recorded) return;
    expect(outcome.reason).toMatch(/not enabled/);
  });

  it('queues a stamped invoice with a counter and the previous hash', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await onboard(deps);

    const first = await new RecordInvoiceForSale(deps).execute(sale);
    expect(first.recorded).toBe(true);
    const stored = store.invoices[0];
    expect(stored.state).toBe('queued');
    expect(stored.invoiceCounterValue).toBe(1);
    expect(stored.previousInvoiceHash).toBe(ZERO_PREVIOUS_INVOICE_HASH);
    expect(stored.qr.length).toBeGreaterThan(0);

    // A second sale takes the next counter and chains to the first.
    await new SubmitInvoice(deps).execute({ invoiceId: stored.id });
    const second = await new RecordInvoiceForSale(deps).execute({ ...sale, orderId: 'order-2', invoiceNumber: 'INV-2' });
    expect(second.recorded).toBe(true);
    expect(store.invoices[1].invoiceCounterValue).toBe(2);
    expect(store.invoices[1].previousInvoiceHash).toBe(stored.invoiceHash);
  });

  it('does not issue a second invoice for the same order', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await onboard(deps);
    const first = await new RecordInvoiceForSale(deps).execute(sale);
    const again = await new RecordInvoiceForSale(deps).execute(sale);
    expect(store.invoices).toHaveLength(1);
    if (first.recorded && again.recorded) expect(again.invoiceId).toBe(first.invoiceId);
  });

  it('tolerates a counter that skips a value', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await onboard(deps);
    // A till took number 1 and died before recording; the chain must still work.
    await deps.invoices.allocateCounter('br-1');
    const outcome = await new RecordInvoiceForSale(deps).execute(sale);
    expect(outcome.recorded).toBe(true);
    expect(store.invoices[0].invoiceCounterValue).toBe(2);
  });
});

describe('submission', () => {
  it('keeps an invoice queued when the network is down, and never loses it', async () => {
    const deps = store.deps({
      submit: async () => {
        throw new Error('getaddrinfo ENOTFOUND gw-fatoora.zatca.gov.sa');
      },
    });
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await onboard(deps);
    await new RecordInvoiceForSale(deps).execute(sale);

    const result = await new SendUnsent(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
    expect(result.stillQueued).toBe(1);
    expect(result.sent).toBe(0);
    expect(store.invoices[0].state).toBe('queued');
    expect(store.invoices[0].attempts).toBe(1);
    expect(store.invoices[0].lastError).toContain('ENOTFOUND');
    expect(store.invoices[0].nextAttemptAt).toBeDefined();
  });

  it('marks a rejected invoice and stops retrying it', async () => {
    const deps = store.deps({
      submit: async () => ({
        status: 400,
        validationResults: { status: 'ERROR', errorMessages: [{ code: 'BR-CO-15', message: 'totals do not match' }] },
      }),
    });
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await onboard(deps);
    await new RecordInvoiceForSale(deps).execute(sale);

    const result = await new SendUnsent(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
    expect(result.rejected).toBe(1);
    expect(store.invoices[0].state).toBe('rejected');
    expect(store.invoices[0].rejection?.[0].code).toBe('BR-CO-15');

    // The reason is visible, and the invoice is not offered again.
    const again = await new SendUnsent(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
    expect(again.alreadySent).toBe(true);
  });

  it('says there was nothing to send when everything is already sent', async () => {
    const deps = store.deps();
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await onboard(deps);
    await new RecordInvoiceForSale(deps).execute(sale);
    const first = await new SendUnsent(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
    expect(first.sent).toBe(1);
    const second = await new SendUnsent(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
    expect(second.alreadySent).toBe(true);
  });

  it('keeps an invoice queued when ZATCA is throttling rather than failing it', async () => {
    const deps = store.deps({ submit: async () => ({ status: 429 }) });
    await new EnableForBranch(deps).execute({ companyId: 'cmp-1', branchId: 'br-1', enabled: true, actorId: 'admin-1', branchName: 'A', seller });
    await onboard(deps);
    await new RecordInvoiceForSale(deps).execute(sale);
    await new SendUnsent(deps).execute({ companyId: 'cmp-1', branchId: 'br-1' });
    expect(store.invoices[0].state).toBe('queued');
    expect(store.invoices[0].lastError).toContain('429');
  });
});
