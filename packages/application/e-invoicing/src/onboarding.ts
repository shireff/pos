/**
 * Onboarding a branch, one step at a time.
 *
 * The steps are ordered and resumable because onboarding is per branch and a
 * tenant with six branches does it six times. Each step checks the one before it
 * and writes the branch's new state, so a branch that stopped after the CSR can
 * come back with an OTP tomorrow and continue without a new key or a new request.
 *
 * Simulation first: a branch onboards against the sandbox and stays there until
 * the platform moves it to production, so nobody goes live by accident.
 */
import {
  CSR_TEMPLATE_NAMES,
  ZERO_PREVIOUS_INVOICE_HASH,
  buildCsr,
  buildSignedInvoice,
  type CsrSubject,
  type OnboardingStep,
  type ZatcaInvoiceInput,
  type ZatcaSettings,
} from '@packages/domain-e-invoicing';
import { ZatcaError, type StoredCertificate, type ZatcaDeps } from './ports';

/** The template name that separates the sandbox from production. */
/**
 * The template the gateway for this environment demands.
 *
 * Three environments, three values, and they are not interchangeable: the gateway
 * answers a bare "Invalid Request" before reading anything else in the CSR when
 * this is wrong. The mapping lives in the domain so a screen, a test and this
 * builder cannot disagree about it.
 */
function templateName(environment: ZatcaSettings['environment']): CsrSubject['templateName'] {
  return CSR_TEMPLATE_NAMES[environment];
}

function csrSubject(settings: ZatcaSettings): CsrSubject {
  const address = settings.seller.nationalAddress;
  return {
    country: address?.countryCode ?? 'SA',
    organization: settings.seller.name,
    organizationalUnit: settings.branchName,
    // ZATCA calls this the asset tracking number the taxpayer gives the unit.
    commonName: settings.egsSerial,
    vatNumber: settings.seller.vatNumber,
    egsSerial: settings.egsSerial,
    registeredAddress: address
      ? `${address.buildingNumber} ${address.streetName}, ${address.district}, ${address.city} ${address.postalCode}`
      : settings.branchName,
    businessCategory: 'Retail',
    // Tax invoice and simplified both supported.
    invoiceTypeFlags: settings.invoiceTypeFlags,
    templateName: templateName(settings.environment),
  };
}

/** The branch must be enabled and configured before any step runs. */
async function requireSettings(deps: ZatcaDeps, companyId: string, branchId: string): Promise<ZatcaSettings> {
  const settings = await deps.settings.findByBranch(companyId, branchId);
  if (!settings || !settings.enabled) {
    throw new ZatcaError('EINVOICING_NOT_ENABLED', 'The ZATCA integration is not enabled for this branch.', 403);
  }
  return settings;
}

function requireStep(settings: ZatcaSettings, minimum: OnboardingStep[], action: string): void {
  if (!minimum.includes(settings.onboarding)) {
    throw new ZatcaError(
      'EINVOICING_ONBOARDING_OUT_OF_ORDER',
      `${action} needs the branch to have reached ${minimum.join(' or ')}; it is at ${settings.onboarding}.`,
      409,
    );
  }
}

/** Step 1: generate the key pair and the CSR, and keep both on the branch. */
export class GenerateCsr {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: { companyId: string; branchId: string }): Promise<{ csrBase64: string }> {
    const settings = await requireSettings(this.deps, input.companyId, input.branchId);
    const { privateKeyPem, publicKeyPem } = await this.deps.keys.generate(input.branchId);
    const der = buildCsr(
      csrSubject(settings),
      new Uint8Array(Buffer.from(publicKeyPem.replace(/-----[^-]+-----|\s/g, ''), 'base64')),
      (info) => new Uint8Array(this.deps.crypto.sign(info, privateKeyPem, 'der')),
    );
    let binary = '';
    for (const byte of der) binary += String.fromCharCode(byte);
    const csrBase64 = Buffer.from(binary, 'binary').toString('base64');
    await this.deps.keys.saveCsr(input.branchId, csrBase64);
    await this.deps.settings.save({ ...settings, onboarding: 'csr-generated', updatedAt: this.deps.clock.now().toISOString() });
    return { csrBase64 };
  }
}

/** Step 2: exchange the CSR and the portal's OTP for a compliance certificate. */
export class RequestComplianceCsid {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: { companyId: string; branchId: string; otp: string }): Promise<StoredCertificate> {
    const settings = await requireSettings(this.deps, input.companyId, input.branchId);
    requireStep(settings, ['csr-generated', 'compliance-issued', 'compliance-checked'], 'Issuing a compliance certificate');
    if (!/^\d{4,8}$/.test(input.otp)) {
      throw new ZatcaError(
        'EINVOICING_INVALID_OTP',
        [
          'That is not the OTP. It is the short numeric code the Fatoora portal shows after you paste the certificate request:',
          'sign in to fatoora.zatca.gov.sa with the tax account, open E-invoicing, choose Onboard a new EGS unit,',
          'pick this branch, paste the request, and the portal shows a code that is valid for about an hour.',
        ].join(' '),
      );
    }
    const csr = await this.deps.keys.readCsr(input.branchId);
    if (!csr) throw new ZatcaError('EINVOICING_CSR_MISSING', 'Generate the CSR before asking for a certificate.', 409);

    let issued;
    try {
      issued = await this.deps.gateway.requestComplianceCsid(csr, input.otp, settings.environment);
    } catch (error) {
      // The failure a person actually hits here is a template mismatch, and the
      // portal reports it as a generic refusal. Naming both templates is the only
      // way they can connect the error they see to the cause.
      const used = templateName(settings.environment);
      const mapping = Object.entries(CSR_TEMPLATE_NAMES)
        .map(([environment, template]) => `${environment} uses ${template}`)
        .join(', ');
      throw new ZatcaError(
        'EINVOICING_COMPLIANCE_CSID_REFUSED',
        [
          `The portal refused the request or the OTP. This branch is on ${settings.environment}, so the CSR was built with certificateTemplateName ${used}.`,
          `Each gateway demands its own template (${mapping}), and a CSR made for one is refused by the others with a bare "Invalid Request" that names neither the field nor the environment.`,
          settings.environment === 'simulation'
            ? 'The OTP must come from the Fatoora Simulation portal on the tax account: it is the only environment that proves the integration with real facility data.'
            : settings.environment === 'sandbox'
              ? 'The developer sandbox takes a dummy OTP and is only for early code; use simulation to prove the integration.'
              : 'The OTP must come from the live Fatoora portal on the tax account.',
          'The code expires within about an hour: if it has, ask the portal for a new one.',
          `The gateway said: ${error instanceof Error ? error.message : String(error)}`,
        ].join(' '),
        400,
      );
    }
    const certificate = await this.storeCertificate(input.branchId, 'compliance', issued);
    await this.deps.settings.save({
      ...settings,
      onboarding: 'compliance-issued',
      updatedAt: this.deps.clock.now().toISOString(),
    });
    return certificate;
  }

  private async storeCertificate(
    branchId: string,
    kind: 'compliance' | 'production',
    issued: { requestId: string; binarySecurityToken: string; secret: string },
  ): Promise<StoredCertificate> {
    // The token ZATCA returns is the certificate, Base64 DER, sometimes wrapped
    // in PEM armour; both forms are accepted and normalised here.
    const derBase64 = issued.binarySecurityToken.replace(/-----[^-]+-----|\s/g, '');
    const certificate: StoredCertificate = {
      branchId,
      kind,
      binarySecurityToken: derBase64,
      secret: issued.secret,
      requestId: issued.requestId,
      certificateDerBase64: derBase64,
      chainDerBase64: [],
      issuedAt: this.deps.clock.now().toISOString(),
      expiresAt: null,
    };
    await this.deps.certificates.save(certificate);
    return certificate;
  }
}

/** Step 3: run ZATCA's compliance checks against a sample invoice. */
export class RunComplianceCheck {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: { companyId: string; branchId: string }): Promise<{
    passed: boolean;
    warnings: readonly { code: string; message: string }[];
    errors: readonly { code: string; message: string }[];
  }> {
    const settings = await requireSettings(this.deps, input.companyId, input.branchId);
    requireStep(settings, ['compliance-issued', 'compliance-checked'], 'The compliance check');
    const certificate = await this.deps.certificates.findByKind(input.branchId, 'compliance');
    if (!certificate) throw new ZatcaError('EINVOICING_CERTIFICATE_MISSING', 'No compliance certificate for this branch.', 409);

    const sample = this.buildSample(settings, certificate, await this.requireKey(input.branchId));

    const response = await this.deps.gateway.checkCompliance(
      { invoiceHash: sample.invoiceHash, uuid: sample.uuid, invoice: sample.invoiceBase64 },
      { binarySecurityToken: certificate.binarySecurityToken, secret: certificate.secret },
      settings.environment,
    );
    const errors = response.validationResults?.errorMessages ?? [];
    const warnings = response.validationResults?.warningMessages ?? [];
    if (errors.length === 0) {
      await this.deps.settings.save({
        ...settings,
        onboarding: 'compliance-checked',
        updatedAt: this.deps.clock.now().toISOString(),
      });
    }
    return { passed: errors.length === 0, warnings, errors };
  }

  /**
   * A sample invoice for ZATCA's compliance check.
   *
   * The check runs against a document, so one has to be built and stamped exactly
   * as a real sale would be; a hand-made payload would test the wrong thing.
   */
  private buildSample(
    settings: ZatcaSettings,
    certificate: StoredCertificate,
    privateKeyPem: string,
  ): { invoiceHash: string; uuid: string; invoiceBase64: string } {
    const now = this.deps.clock.now();
    const uuid = this.deps.ids.next();
    const input: ZatcaInvoiceInput = {
      kind: 'simplified',
      invoiceNumber: `SAMPLE-${now.getTime()}`,
      uuid,
      issuedAt: now.toISOString(),
      timeZone: 'Asia/Riyadh',
      invoiceCounterValue: 1,
      previousInvoiceHash: ZERO_PREVIOUS_INVOICE_HASH,
      currencyCode: 'SAR',
      seller: settings.seller,
      lines: [
        {
          id: '1',
          name: 'Compliance sample',
          quantity: 1,
          unitPriceHalalas: 10000,
          lineExtensionHalalas: 10000,
          vatRate: 15,
          vatHalalas: 1500,
          taxCategory: 'S',
        },
      ],
      totals: { taxExclusiveHalalas: 10000, taxHalalas: 1500, taxInclusiveHalalas: 11500, payableHalalas: 11500 },
    };
    const signed = buildSignedInvoice(
      input,
      this.deps.materials.describe(certificate, privateKeyPem),
      this.deps.crypto,
    );
    return { invoiceHash: signed.invoiceHash, uuid, invoiceBase64: Buffer.from(signed.xml, 'utf8').toString('base64') };
  }

  private async requireKey(branchId: string): Promise<string> {
    const key = await this.deps.keys.read(branchId);
    if (!key) throw new ZatcaError('EINVOICING_KEY_MISSING', 'This branch has no stamping key.', 409);
    return key;
  }
}

/** Step 4: exchange the compliance certificate for the production one. */
export class RequestProductionCsid {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: { companyId: string; branchId: string }): Promise<StoredCertificate> {
    const settings = await requireSettings(this.deps, input.companyId, input.branchId);
    requireStep(settings, ['compliance-checked', 'production-issued'], 'Issuing a production certificate');
    const compliance = await this.deps.certificates.findByKind(input.branchId, 'compliance');
    if (!compliance) throw new ZatcaError('EINVOICING_CERTIFICATE_MISSING', 'No compliance certificate for this branch.', 409);

    const issued = await this.deps.gateway.requestProductionCsid(
      compliance.requestId,
      { binarySecurityToken: compliance.binarySecurityToken, secret: compliance.secret },
      settings.environment,
    );
    const derBase64 = issued.binarySecurityToken.replace(/-----[^-]+-----|\s/g, '');
    const certificate: StoredCertificate = {
      branchId: input.branchId,
      kind: 'production',
      binarySecurityToken: derBase64,
      secret: issued.secret,
      requestId: issued.requestId,
      certificateDerBase64: derBase64,
      chainDerBase64: [],
      issuedAt: this.deps.clock.now().toISOString(),
      expiresAt: null,
    };
    await this.deps.certificates.save(certificate);
    await this.deps.settings.save({
      ...settings,
      onboarding: 'production-issued',
      updatedAt: this.deps.clock.now().toISOString(),
    });
    return certificate;
  }
}
