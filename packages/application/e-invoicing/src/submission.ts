/**
 * Issuing an invoice and getting it to Fatoora.
 *
 * The rule that shapes this file: **a sale never fails because of ZATCA**. The
 * invoice is written locally, stamped locally and queued; the network is somebody
 * else's problem, later. A branch that is offline for a day keeps every invoice
 * and sends them when the link returns, which is the state this product runs in
 * most of the time.
 *
 * The second rule: a rejection is terminal and visible. ZATCA refusing a document
 * on a business rule will refuse it again, so retrying is a loop that hides the
 * problem from the only person who can fix it.
 */
import {
  ZERO_PREVIOUS_INVOICE_HASH,
  backoffMs,
  buildSignedInvoice,
  classifyResponse,
  isDue,
  summariseSendUnsent,
  type SendUnsentResult,
  type ZatcaInvoiceInput,
  type ZatcaInvoiceLine,
  type ZatcaSettings,
} from '@packages/domain-e-invoicing';
import { ZatcaError, type StoredInvoice, type ZatcaDeps } from './ports';

/** The sale facts an invoice is built from. */
export interface SaleInvoiceInput {
  readonly companyId: string;
  readonly branchId: string;
  readonly orderId: string;
  readonly invoiceNumber: string;
  readonly issuedAt: string;
  readonly lines: readonly ZatcaInvoiceLine[];
  readonly totals: ZatcaInvoiceInput['totals'];
  readonly buyer?: ZatcaInvoiceInput['buyer'];
  readonly paymentMeansCode?: string;
  /**
   * How this sale is issued. Absent means the branch's default. A sale to a
   * named business is a standard invoice even in a shop whose counter default
   * is the simplified one, so the choice belongs to the sale.
   */
  readonly invoiceKind?: ZatcaInvoiceInput['kind'];
}

/** What recording an invoice produced. */
export type RecordInvoiceOutcome =
  | { readonly recorded: true; readonly invoiceId: string; readonly invoiceHash: string; readonly qr: string }
  | { readonly recorded: false; readonly reason: string };

/**
 * Records the invoice for a completed sale.
 *
 * Returns rather than throws when the branch cannot submit yet: a branch with no
 * certificate still sells, and still prints its five-tag QR. The sale path calls
 * this and moves on.
 */
export class RecordInvoiceForSale {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: SaleInvoiceInput): Promise<RecordInvoiceOutcome> {
    const settings = await this.deps.settings.findByBranch(input.companyId, input.branchId);
    if (!settings || !settings.enabled) return { recorded: false, reason: 'The ZATCA integration is not enabled for this branch.' };
    if (settings.onboarding !== 'production-issued' && settings.onboarding !== 'compliance-checked') {
      return { recorded: false, reason: `This branch has not finished onboarding (${settings.onboarding}).` };
    }

    const certificate = await this.deps.certificates.findActive(input.branchId);
    if (!certificate) return { recorded: false, reason: 'This branch holds no certificate to stamp with.' };
    const privateKeyPem = await this.deps.keys.read(input.branchId);
    if (!privateKeyPem) return { recorded: false, reason: 'This branch has no stamping key.' };

    const existing = await this.deps.invoices.findByOrder(input.orderId);
    // A retried sale must not produce a second invoice: one order, one document.
    if (existing) return { recorded: true, invoiceId: existing.id, invoiceHash: existing.invoiceHash, qr: existing.qr };

    const counter = await this.deps.invoices.allocateCounter(input.branchId);
    const previousInvoiceHash = (await this.deps.invoices.lastAcceptedHash(input.branchId)) ?? ZERO_PREVIOUS_INVOICE_HASH;

    const invoiceInput: ZatcaInvoiceInput = {
      kind: input.invoiceKind ?? settings.invoiceKind,
      invoiceNumber: input.invoiceNumber,
      uuid: this.deps.ids.next(),
      issuedAt: input.issuedAt,
      timeZone: 'Asia/Riyadh',
      invoiceCounterValue: counter,
      previousInvoiceHash,
      currencyCode: 'SAR',
      seller: settings.seller,
      buyer: input.buyer,
      lines: input.lines,
      totals: input.totals,
      paymentMeansCode: input.paymentMeansCode,
    };

    const signed = buildSignedInvoice(invoiceInput, this.deps.materials.describe(certificate, privateKeyPem), this.deps.crypto);
    const now = this.deps.clock.now();
    const record: StoredInvoice = {
      id: this.deps.ids.next(),
      companyId: input.companyId,
      branchId: input.branchId,
      orderId: input.orderId,
      invoiceNumber: input.invoiceNumber,
      uuid: invoiceInput.uuid,
      kind: input.invoiceKind ?? settings.invoiceKind,
      buyer: input.buyer,
      invoiceCounterValue: counter,
      previousInvoiceHash,
      issuedAt: input.issuedAt,
      xml: signed.xml,
      invoiceHash: signed.invoiceHash,
      qr: signed.qr,
      state: 'queued',
      attempts: 0,
      nextAttemptAt: now.toISOString(),
    };
    await this.deps.invoices.create(record);
    await this.deps.settings.save({
      ...settings,
      lastInvoiceCounter: counter,
      updatedAt: now.toISOString(),
    });
    return { recorded: true, invoiceId: record.id, invoiceHash: signed.invoiceHash, qr: signed.qr };
  }
}

/** Submits one stored invoice and records what ZATCA said. */
export class SubmitInvoice {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: { invoiceId: string }): Promise<StoredInvoice['state']> {
    const invoice = await this.deps.invoices.findById(input.invoiceId);
    if (!invoice) throw new ZatcaError('EINVOICING_INVOICE_NOT_FOUND', 'No such invoice.', 404);
    if (invoice.state === 'sent') return 'sent';

    const certificate = await this.deps.certificates.findActive(invoice.branchId);
    if (!certificate) {
      await this.recordAttempt(invoice, { state: 'queued', attempts: invoice.attempts, lastError: 'No certificate for this branch.' });
      return 'queued';
    }

    const settings = await this.deps.settings.findByBranch(invoice.companyId, invoice.branchId);
    if (!settings) {
      await this.recordAttempt(invoice, { state: 'queued', attempts: invoice.attempts, lastError: 'No settings for this branch.' });
      return 'queued';
    }
    const now = this.deps.clock.now();
    try {
      const response = await this.deps.gateway.submit(
        invoice.kind,
        { invoiceHash: invoice.invoiceHash, uuid: invoice.uuid, invoice: Buffer.from(invoice.xml, 'utf8').toString('base64') },
        { binarySecurityToken: certificate.binarySecurityToken, secret: certificate.secret },
        settings.environment,
      );
      const classified = classifyResponse(response);
      await this.recordAttempt(invoice, {
        state: classified.state,
        attempts: invoice.attempts + 1,
        lastAttemptAt: now.toISOString(),
        nextAttemptAt:
          classified.state === 'queued' ? new Date(now.getTime() + backoffMs(invoice.attempts + 1)).toISOString() : undefined,
        lastError: classified.error,
        rejection: classified.rejection,
        zatcaResponse: response,
      });
      return classified.state;
    } catch (error) {
      // A transport failure is the invoice's problem least of all: keep it queued
      // with the reason and let the backoff schedule try again.
      await this.recordAttempt(invoice, {
        state: 'queued',
        attempts: invoice.attempts + 1,
        lastAttemptAt: now.toISOString(),
        nextAttemptAt: new Date(now.getTime() + backoffMs(invoice.attempts + 1)).toISOString(),
        lastError: (error as Error).message,
      });
      return 'queued';
    }
  }

  private async recordAttempt(
    invoice: StoredInvoice,
    patch: Parameters<ZatcaDeps['invoices']['updateSubmission']>[1],
  ): Promise<void> {
    await this.deps.invoices.updateSubmission(invoice.id, patch);
  }
}

/**
 * The button every user gets: send whatever has not been sent.
 *
 * `alreadySent: true` is the answer when there was nothing to do, so the UI can
 * say so instead of implying a retry happened.
 */
export class SendUnsent {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: { companyId: string; branchId: string }): Promise<SendUnsentResult> {
    const settings = await this.deps.settings.findByBranch(input.companyId, input.branchId);
    if (!settings || !settings.enabled) {
      throw new ZatcaError('EINVOICING_NOT_ENABLED', 'The ZATCA integration is not enabled for this branch.', 403);
    }
    const unsent = (await this.deps.invoices.findUnsent(input.branchId)).filter((invoice) =>
      isDue({ state: invoice.state, attempts: invoice.attempts, nextAttemptAt: invoice.nextAttemptAt }, this.deps.clock.now()),
    );
    const submit = new SubmitInvoice(this.deps);
    const results: Array<{ state: StoredInvoice['state'] }> = [];
    for (const invoice of unsent) {
      results.push({ state: await submit.execute({ invoiceId: invoice.id }) });
    }
    return summariseSendUnsent(results);
  }
}

/** Everything a shop can see about its invoices. */
export class ListInvoices {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: {
    companyId: string;
    branchId?: string;
    state?: StoredInvoice['state'];
  }): Promise<StoredInvoice[]> {
    return this.deps.invoices.list(input.companyId, { branchId: input.branchId, state: input.state });
  }
}

/** Rejects a settings edit that would claim an onboarding it has not done. */
export function assertBranchConfigured(settings: ZatcaSettings | null): asserts settings is ZatcaSettings {
  if (!settings || !settings.enabled) {
    throw new ZatcaError('EINVOICING_NOT_ENABLED', 'The ZATCA integration is not enabled for this branch.', 403);
  }
}

/** One line of a return, as the credit note needs it. */
export interface ReturnCreditNoteLine {
  readonly name: string;
  readonly sku?: string | null;
  readonly quantity: number;
  /** The unit the refunded quantity was sold in, e.g. "kg". */
  readonly unit?: string;
  /** The refund for this line, VAT included, in halalas. */
  readonly refundHalalas: number;
  readonly vatRate: number;
}

export interface ReturnCreditNoteInput {
  readonly companyId: string;
  readonly branchId: string;
  /** The order the goods were bought on. */
  readonly orderId: string;
  /** The return itself; the credit note is idempotent on it, not on the order. */
  readonly returnId: string;
  readonly reason: string;
  readonly lines: readonly ReturnCreditNoteLine[];
  readonly issuedAt: string;
}

/**
 * A return against an e-invoiced sale is a credit note.
 *
 * The fiscal world does not reverse an invoice with a negative invoice: it issues
 * a credit note that names the original, and ZATCA matches the two by the
 * original's number and UUID. Until this existed, a return produced nothing
 * fiscal at all, which is the gap this closes.
 *
 * Like the sale path, it returns rather than throws when the branch cannot issue
 * one: a shop with no certificate still takes returns, and the money still goes
 * back. The reason is recorded so the invoice list can say why a return has no
 * credit note.
 */
export class RecordCreditNoteForReturn {
  public constructor(private readonly deps: ZatcaDeps) {}

  public async execute(input: ReturnCreditNoteInput): Promise<RecordInvoiceOutcome> {
    const settings = await this.deps.settings.findByBranch(input.companyId, input.branchId);
    if (!settings || !settings.enabled) {
      return { recorded: false, reason: 'The ZATCA integration is not enabled for this branch.' };
    }
    if (settings.onboarding !== 'production-issued' && settings.onboarding !== 'compliance-checked') {
      return { recorded: false, reason: `This branch has not finished onboarding (${settings.onboarding}).` };
    }

    const original = await this.deps.invoices.findByOrder(input.orderId);
    if (!original) {
      return { recorded: false, reason: 'The sale this return is against was not e-invoiced, so there is nothing to credit.' };
    }
    if (original.kind === 'standard' && !original.buyer) {
      return {
        recorded: false,
        reason:
          'The original standard invoice was recorded without the buyer, and a standard credit note cannot be cleared without one.',
      };
    }

    // One return, one credit note: a retried request must not issue a second.
    const existing = await this.deps.invoices.findByOrder(input.returnId);
    if (existing) {
      return { recorded: true, invoiceId: existing.id, invoiceHash: existing.invoiceHash, qr: existing.qr };
    }

    const certificate = await this.deps.certificates.findActive(input.branchId);
    if (!certificate) return { recorded: false, reason: 'This branch holds no certificate to stamp with.' };
    const privateKeyPem = await this.deps.keys.read(input.branchId);
    if (!privateKeyPem) return { recorded: false, reason: 'This branch has no stamping key.' };

    const counter = await this.deps.invoices.allocateCounter(input.branchId);
    const previousInvoiceHash = (await this.deps.invoices.lastAcceptedHash(input.branchId)) ?? ZERO_PREVIOUS_INVOICE_HASH;

    // The refunds are what the customer got back, VAT included. The note splits
    // them the same way the sale split its prices, so the VAT in the note is the
    // VAT that was charged and not a rate applied to a rounded total.
    const lines: ZatcaInvoiceLine[] = input.lines.map((line, index) => {
      const net = vatExclusive(line.refundHalalas, line.vatRate);
      return {
        id: String(index + 1),
        name: line.name,
        sku: line.sku ?? undefined,
        quantity: line.quantity,
        unit: line.unit,
        unitPriceHalalas: Math.round(net / Math.max(line.quantity, 1)),
        lineExtensionHalalas: net,
        vatRate: line.vatRate,
        vatHalalas: line.refundHalalas - net,
        taxCategory: 'S',
      };
    });
    const taxExclusiveHalalas = lines.reduce((sum, line) => sum + line.lineExtensionHalalas, 0);
    const taxHalalas = lines.reduce((sum, line) => sum + line.vatHalalas, 0);

    const invoiceInput: ZatcaInvoiceInput = {
      // A note is the same kind as the document it corrects: a credit note
      // against a standard invoice is cleared, not reported, and one against a
      // simplified invoice is reported.
      kind: original.kind,
      invoiceNumber: `${original.invoiceNumber}-CN-${input.returnId.slice(-6)}`,
      uuid: this.deps.ids.next(),
      issuedAt: input.issuedAt,
      timeZone: 'Asia/Riyadh',
      invoiceCounterValue: counter,
      previousInvoiceHash,
      currencyCode: 'SAR',
      seller: settings.seller,
      // A standard credit note is cleared against the same named buyer as the
      // sale it corrects, so the buyer comes from the stored invoice rather than
      // from the return, which never carried one.
      buyer: original.kind === 'standard' ? original.buyer : undefined,
      lines,
      totals: {
        taxExclusiveHalalas,
        taxHalalas,
        taxInclusiveHalalas: taxExclusiveHalalas + taxHalalas,
        payableHalalas: taxExclusiveHalalas + taxHalalas,
      },
      documentType: 'credit-note',
      billingReference: { invoiceNumber: original.invoiceNumber, uuid: original.uuid },
      reason: input.reason,
      notes: [input.reason],
    };

    const signed = buildSignedInvoice(invoiceInput, this.deps.materials.describe(certificate, privateKeyPem), this.deps.crypto);
    const now = this.deps.clock.now();
    const record: StoredInvoice = {
      id: this.deps.ids.next(),
      companyId: input.companyId,
      branchId: input.branchId,
      orderId: input.returnId,
      invoiceNumber: invoiceInput.invoiceNumber,
      uuid: invoiceInput.uuid,
      kind: settings.invoiceKind,
      documentType: 'credit-note',
      billingReference: { invoiceNumber: original.invoiceNumber, uuid: original.uuid },
      invoiceCounterValue: counter,
      previousInvoiceHash,
      issuedAt: input.issuedAt,
      xml: signed.xml,
      invoiceHash: signed.invoiceHash,
      qr: signed.qr,
      state: 'queued',
      attempts: 0,
      nextAttemptAt: now.toISOString(),
    };
    await this.deps.invoices.create(record);
    await this.deps.settings.save({ ...settings, lastInvoiceCounter: counter, updatedAt: now.toISOString() });
    return { recorded: true, invoiceId: record.id, invoiceHash: signed.invoiceHash, qr: signed.qr };
  }
}

/** The net part of a VAT-inclusive amount, rounded to the halala. */
function vatExclusive(grossHalalas: number, vatRate: number): number {
  const divisor = 1 + vatRate / 100;
  return Math.round(grossHalalas / divisor);
}
