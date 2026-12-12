/**
 * Storage for e-invoicing (docs/Zatca.md §1).
 *
 * Three collections and one counter. Two things here are not ordinary CRUD:
 *
 *   - The invoice counter is allocated with an atomic `$inc`, because several
 *     tills draw from one branch's sequence and a read-then-write would hand the
 *     same number to two of them. Gaps are expected; repeats are not.
 *   - The certificate secret and the private key are stored encrypted, because
 *     together they are the branch's ability to stamp invoices as that taxpayer.
 */
import { Binary, Int32 } from 'mongodb';
import type {
  StoredCertificate,
  StoredInvoice,
  SubmissionPatch,
  SigningKeyStore,
  ZatcaCertificateRepository,
  ZatcaInvoiceRepository,
  ZatcaSettingsRepository,
} from '@packages/application-e-invoicing';
import type { SubmissionState, ZatcaSettings } from '@packages/domain-e-invoicing';
import { getMongoDb } from '../src/mongo-connection';
import { decrypt, encrypt } from '../src/encryption';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Doc = any;

const SETTINGS = 'zatca_settings';
const CERTIFICATES = 'zatca_certificates';
const INVOICES = 'zatca_invoices';
const KEYS = 'zatca_signing_keys';
const COUNTERS = 'zatca_invoice_counters';

function settingsKey(companyId: string, branchId: string): string {
  return `${companyId}:${branchId}`;
}

/** Per-branch settings, keyed by company and branch. */
export class MongoZatcaSettingsRepository implements ZatcaSettingsRepository {
  public async findByBranch(companyId: string, branchId: string): Promise<ZatcaSettings | null> {
    const db = await getMongoDb();
    const doc = await db.collection<Doc>(SETTINGS).findOne({ _id: settingsKey(companyId, branchId) });
    return doc ? toSettings(doc) : null;
  }

  public async listByCompany(companyId: string): Promise<ZatcaSettings[]> {
    const db = await getMongoDb();
    const docs = await db.collection<Doc>(SETTINGS).find({ company_id: companyId }).sort({ branch_id: 1 }).toArray();
    return docs.map(toSettings);
  }

  public async save(settings: ZatcaSettings): Promise<void> {
    const db = await getMongoDb();
    await db.collection<Doc>(SETTINGS).updateOne(
      { _id: settingsKey(settings.companyId, settings.branchId) },
      {
        $set: {
          company_id: settings.companyId,
          branch_id: settings.branchId,
          enabled: settings.enabled,
          environment: settings.environment,
          invoice_kind: settings.invoiceKind,
          invoice_type_flags: settings.invoiceTypeFlags,
          egs_serial: settings.egsSerial,
          seller: settings.seller,
          branch_name: settings.branchName,
          solution_name: settings.solutionName,
          model_version: settings.modelVersion,
          onboarding: settings.onboarding,
          last_invoice_counter: new Int32(settings.lastInvoiceCounter),
          enabled_at: settings.enabledAt ? new Date(settings.enabledAt) : null,
          enabled_by: settings.enabledBy ?? null,
          updated_at: new Date(settings.updatedAt ?? new Date().toISOString()),
        },
      },
      { upsert: true },
    );
  }
}

function toSettings(doc: Doc): ZatcaSettings {
  return {
    companyId: String(doc.company_id),
    branchId: String(doc.branch_id),
    enabled: Boolean(doc.enabled),
    environment: doc.environment,
    invoiceKind: doc.invoice_kind,
    invoiceTypeFlags: doc.invoice_type_flags ?? '1100',
    egsSerial: String(doc.egs_serial),
    seller: doc.seller,
    branchName: String(doc.branch_name),
    solutionName: String(doc.solution_name),
    modelVersion: String(doc.model_version),
    onboarding: doc.onboarding,
    lastInvoiceCounter: Number(doc.last_invoice_counter ?? 0),
    enabledAt: doc.enabled_at ? new Date(doc.enabled_at).toISOString() : undefined,
    enabledBy: doc.enabled_by ?? undefined,
    updatedAt: doc.updated_at ? new Date(doc.updated_at).toISOString() : undefined,
  };
}

/** Certificates per branch, with the secret encrypted at rest. */
export class MongoZatcaCertificateRepository implements ZatcaCertificateRepository {
  public async findActive(branchId: string): Promise<StoredCertificate | null> {
    // Production wins once it exists: it is the certificate ZATCA expects on a
    // live invoice, and the compliance one only exists to obtain it.
    return (await this.findByKind(branchId, 'production')) ?? (await this.findByKind(branchId, 'compliance'));
  }

  public async findByKind(branchId: string, kind: 'compliance' | 'production'): Promise<StoredCertificate | null> {
    const db = await getMongoDb();
    const doc = await db.collection<Doc>(CERTIFICATES).findOne({ branch_id: branchId, kind });
    if (!doc) return null;
    return {
      branchId: String(doc.branch_id),
      kind: doc.kind,
      binarySecurityToken: String(doc.binary_security_token),
      secret: await decrypt(doc.secret as Binary),
      requestId: String(doc.request_id),
      certificateDerBase64: String(doc.certificate_der),
      chainDerBase64: doc.chain_der ?? [],
      issuedAt: new Date(doc.issued_at).toISOString(),
      expiresAt: doc.expires_at ? new Date(doc.expires_at).toISOString() : null,
    };
  }

  public async save(certificate: StoredCertificate): Promise<void> {
    const db = await getMongoDb();
    await db.collection<Doc>(CERTIFICATES).updateOne(
      { branch_id: certificate.branchId, kind: certificate.kind },
      {
        $set: {
          branch_id: certificate.branchId,
          kind: certificate.kind,
          binary_security_token: certificate.binarySecurityToken,
          secret: await encrypt(certificate.secret),
          request_id: certificate.requestId,
          certificate_der: certificate.certificateDerBase64,
          chain_der: certificate.chainDerBase64,
          issued_at: new Date(certificate.issuedAt),
          expires_at: certificate.expiresAt ? new Date(certificate.expiresAt) : null,
        },
      },
      { upsert: true },
    );
  }
}

/** Invoices and the branch counter. */
export class MongoZatcaInvoiceRepository implements ZatcaInvoiceRepository {
  public async create(invoice: StoredInvoice): Promise<void> {
    const db = await getMongoDb();
    await db.collection<Doc>(INVOICES).insertOne({
      _id: invoice.id,
      company_id: invoice.companyId,
      branch_id: invoice.branchId,
      order_id: invoice.orderId,
      invoice_number: invoice.invoiceNumber,
      uuid: invoice.uuid,
      kind: invoice.kind,
      document_type: invoice.documentType ?? 'invoice',
      billing_reference: invoice.billingReference ?? null,
      buyer: invoice.buyer ?? null,
      icv: new Int32(invoice.invoiceCounterValue),
      pih: invoice.previousInvoiceHash,
      issued_at: new Date(invoice.issuedAt),
      xml: invoice.xml,
      invoice_hash: invoice.invoiceHash,
      qr: invoice.qr,
      state: invoice.state,
      attempts: new Int32(invoice.attempts),
      next_attempt_at: invoice.nextAttemptAt ? new Date(invoice.nextAttemptAt) : null,
      created_at: new Date(),
    });
  }

  public async findById(id: string): Promise<StoredInvoice | null> {
    const db = await getMongoDb();
    const doc = await db.collection<Doc>(INVOICES).findOne({ _id: id });
    return doc ? toInvoice(doc) : null;
  }

  public async findByOrder(orderId: string): Promise<StoredInvoice | null> {
    const db = await getMongoDb();
    const doc = await db.collection<Doc>(INVOICES).findOne({ order_id: orderId });
    return doc ? toInvoice(doc) : null;
  }

  public async findDue(branchId: string, now: Date, limit: number): Promise<StoredInvoice[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<Doc>(INVOICES)
      .find({ branch_id: branchId, state: 'queued', next_attempt_at: { $lte: now } })
      .sort({ icv: 1 })
      .limit(limit)
      .toArray();
    return docs.map(toInvoice);
  }

  public async findUnsent(branchId: string): Promise<StoredInvoice[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<Doc>(INVOICES)
      .find({ branch_id: branchId, state: { $in: ['queued', 'submitting'] } })
      .sort({ icv: 1 })
      .toArray();
    return docs.map(toInvoice);
  }

  public async list(
    companyId: string,
    filter: { branchId?: string; state?: SubmissionState } = {},
  ): Promise<StoredInvoice[]> {
    const db = await getMongoDb();
    const query: Doc = { company_id: companyId };
    if (filter.branchId) query.branch_id = filter.branchId;
    if (filter.state) query.state = filter.state;
    const docs = await db.collection<Doc>(INVOICES).find(query).sort({ issued_at: -1 }).limit(500).toArray();
    return docs.map(toInvoice);
  }

  public async updateSubmission(id: string, patch: SubmissionPatch): Promise<void> {
    const db = await getMongoDb();
    await db.collection<Doc>(INVOICES).updateOne(
      { _id: id },
      {
        $set: {
          state: patch.state,
          attempts: new Int32(patch.attempts),
          last_attempt_at: patch.lastAttemptAt ? new Date(patch.lastAttemptAt) : null,
          next_attempt_at: patch.nextAttemptAt ? new Date(patch.nextAttemptAt) : null,
          last_error: patch.lastError ?? null,
          rejection: patch.rejection ?? null,
          zatca_response: patch.zatcaResponse ?? null,
        },
      },
    );
  }

  /**
   * The branch's next counter value.
   *
   * One atomic increment, so two tills can never draw the same number. The value
   * is not rolled back if the sale is abandoned: a gap is acceptable, a repeat is
   * not.
   */
  public async allocateCounter(branchId: string): Promise<number> {
    const db = await getMongoDb();
    const result = await db
      .collection<Doc>(COUNTERS)
      .findOneAndUpdate({ _id: branchId }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' });
    const doc = (result as Doc)?.value ?? (result as Doc);
    return Number(doc?.value ?? 1);
  }

  public async lastAcceptedHash(branchId: string): Promise<string | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<Doc>(INVOICES)
      .findOne({ branch_id: branchId, state: 'sent' }, { sort: { icv: -1 } });
    return doc ? String(doc.invoice_hash) : null;
  }
}

function toInvoice(doc: Doc): StoredInvoice {
  return {
    id: String(doc._id),
    companyId: String(doc.company_id),
    branchId: String(doc.branch_id),
    orderId: String(doc.order_id),
    invoiceNumber: String(doc.invoice_number),
    uuid: String(doc.uuid),
    kind: doc.kind,
    documentType: doc.document_type ?? 'invoice',
    billingReference: doc.billing_reference ?? undefined,
    buyer: doc.buyer ?? undefined,
    invoiceCounterValue: Number(doc.icv),
    previousInvoiceHash: String(doc.pih),
    issuedAt: new Date(doc.issued_at).toISOString(),
    xml: String(doc.xml),
    invoiceHash: String(doc.invoice_hash),
    qr: String(doc.qr),
    state: doc.state,
    attempts: Number(doc.attempts ?? 0),
    nextAttemptAt: doc.next_attempt_at ? new Date(doc.next_attempt_at).toISOString() : undefined,
    lastAttemptAt: doc.last_attempt_at ? new Date(doc.last_attempt_at).toISOString() : undefined,
    lastError: doc.last_error ?? undefined,
    rejection: doc.rejection ?? undefined,
    zatcaResponse: doc.zatca_response ?? undefined,
  };
}

/** The branch's stamping key and CSR, encrypted at rest. */
export class MongoBranchKeyStore implements SigningKeyStore {
  public constructor(
    private readonly makePair: () => { privateKeyPem: string; publicKeyPem: string },
  ) {}

  public async generate(branchId: string): Promise<{ privateKeyPem: string; publicKeyPem: string }> {
    const pair = this.makePair();
    const db = await getMongoDb();
    await db.collection<Doc>(KEYS).updateOne(
      { _id: branchId },
      {
        $set: { private_key: await encrypt(pair.privateKeyPem), public_key: pair.publicKeyPem, created_at: new Date() },
        $unset: { csr: '' },
      },
      { upsert: true },
    );
    return pair;
  }

  public async read(branchId: string): Promise<string | null> {
    const db = await getMongoDb();
    const doc = await db.collection<Doc>(KEYS).findOne({ _id: branchId });
    if (!doc?.private_key) return null;
    return decrypt(doc.private_key as Binary);
  }

  public async saveCsr(branchId: string, csrBase64: string): Promise<void> {
    const db = await getMongoDb();
    await db.collection<Doc>(KEYS).updateOne({ _id: branchId }, { $set: { csr: csrBase64 } }, { upsert: true });
  }

  public async readCsr(branchId: string): Promise<string | null> {
    const db = await getMongoDb();
    const doc = await db.collection<Doc>(KEYS).findOne({ _id: branchId });
    return doc?.csr ?? null;
  }
}
