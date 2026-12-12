/**
 * The ZATCA e-invoicing vocabulary (docs/Zatca.md).
 *
 * Everything here is the shape the domain reasons about: who the taxpayer is,
 * what a signed invoice is, and what has happened to it since it was issued.
 * Nothing in this file knows about HTTP, MongoDB or React, so the same objects
 * describe an invoice on a shop's disk and an invoice on its way to Fatoora.
 */

/** Which Fatoora environment an EGS unit is onboarded to. */
/**
 * The three ZATCA gateways, which are three different environments rather than
 * two with a switch.
 *
 * - `sandbox` is the developer portal: canned certificates, a dummy OTP, and only
 *   meant for early code.
 * - `simulation` is the Fatoora Simulation Portal: a real OTP from the taxpayer's
 *   own portal account, real facility data, no tax effect. This is the one that
 *   proves an integration.
 * - `production` is the live gateway.
 *
 * They are not interchangeable: each demands its own CSR certificate template,
 * and a CSR made for one is refused by the others with a bare "Invalid Request".
 */
export type ZatcaEnvironment = 'sandbox' | 'simulation' | 'production';

/**
 * The certificate template name each gateway demands, in its CSR extension
 * `1.3.6.1.4.1.311.20.2`, encoded as a PrintableString.
 *
 * Sources: ZATCA Fatoora Portal User Manual (production `ZATCA-Code-Signing`,
 * Simulation Portal `PREZATCA-Code-Signing`); ZATCA developer-forum answer from
 * ZATCA staff on the simulation/sandbox split, and every maintained implementation
 * that has had to satisfy the gateways, for `TSTZATCA-Code-Signing` belonging to
 * the developer sandbox rather than to simulation.
 *
 * The mapping is stated once here because it is the single most expensive thing
 * to get wrong: the gateway answers `Invalid Request` before reading anything
 * else in the CSR, so the error names neither the field nor the environment.
 *
 * One caveat on the sandbox row, so nobody "corrects" it later: the simulation
 * and production rows rest on ZATCA's own manual and its staff's forum answers,
 * while the sandbox row rests on ZATCA staff answers and the SDK's `-nonprod`
 * flag rather than a published PDF. The developer portal does not validate the
 * template at all, so a green sandbox run proves nothing about this row either
 * way.
 */
export const CSR_TEMPLATE_NAMES: Readonly<Record<ZatcaEnvironment, string>> = {
  sandbox: 'TSTZATCA-Code-Signing',
  simulation: 'PREZATCA-Code-Signing',
  production: 'ZATCA-Code-Signing',
};

/** Which environment a CSR template belongs to, for explaining a refusal. */
export function environmentForTemplate(template: string): ZatcaEnvironment | null {
  const entry = Object.entries(CSR_TEMPLATE_NAMES).find(([, value]) => value === template);
  return entry ? (entry[0] as ZatcaEnvironment) : null;
}

/**
 * Which Fatoora transaction an invoice goes through.
 *
 * A standard tax invoice (B2B) is *cleared* before the buyer receives it, so it
 * must be accepted at issue time. A simplified tax invoice (B2C) is *reported*
 * within 24 hours and is valid the moment the shop stamps it. A POS sells to
 * consumers, so its invoices are simplified; a shop that bills a company issues
 * a standard one.
 */
export type InvoiceKind = 'standard' | 'simplified';

/**
 * What the document is, as opposed to how it is cleared.
 *
 * A credit note is what a return against an e-invoiced sale becomes in the fiscal
 * world, and a debit note is its mirror. They are separate documents with their
 * own UBL type codes (381 and 383), not invoices with a negative amount: ZATCA
 * reads the type code, and a negative invoice is rejected.
 */
export type DocumentType = 'invoice' | 'credit-note' | 'debit-note';

/** The UBL type code for each document type: invoice, credit note, debit note. */
export const DOCUMENT_TYPE_CODES: Readonly<Record<DocumentType, string>> = {
  invoice: '388',
  'credit-note': '381',
  'debit-note': '383',
};

/** Certificate a tenant holds for one EGS unit. */
export type CertificateKind = 'compliance' | 'production';

/**
 * Where an invoice stands with ZATCA.
 *
 * `queued` and `rejected` are the two states a shopkeeper has to be able to see:
 * one is work still owed, the other is work ZATCA refused and will never accept
 * on its own. A rejected invoice is never retried in a loop.
 */
export type SubmissionState = 'queued' | 'submitting' | 'sent' | 'rejected';

/** A Saudi national address, as ZATCA's UBL profile carries it. */
export interface NationalAddress {
  readonly buildingNumber: string;
  readonly streetName: string;
  readonly district: string;
  readonly city: string;
  readonly postalCode: string;
  /** The four-digit additional number; ZATCA requires it when it exists. */
  readonly additionalNumber?: string;
  /** ISO 3166-1 alpha-2; Saudi invoices are always `SA`. */
  readonly countryCode: string;
}

/** A seller or buyer as the invoice prints it. */
export interface ZatcaParty {
  readonly name: string;
  /** 15-digit Saudi VAT registration number. */
  readonly vatNumber: string;
  readonly nationalAddress?: NationalAddress;
  /** Commercial registration number, when the tenant has one. */
  readonly registrationNumber?: string;
}

/**
 * A buyer as the invoice names them.
 *
 * A standard invoice may be issued to a buyer who is not VAT registered, and
 * ZATCA then identifies them by another registered ID (a commercial register
 * number, a national ID). So the buyer's VAT number is optional while the
 * seller's is not: the shop always has one, a business customer may not.
 */
/**
 * The scheme that says which document a buyer's identification number came from.
 *
 * ZATCA's BT-46-1 list (XML Implementation Standard, rule BR-KSA-14): a buyer
 * that is not VAT registered is identified by one of these, and the number alone
 * is refused because the same digits mean different things depending on source.
 */
export type BuyerIdScheme =
  | 'TIN'
  | 'CRN'
  | 'MOM'
  | 'MLS'
  | '700'
  | 'SAG'
  | 'NAT'
  | 'GCC'
  | 'IQA'
  | 'PAS'
  | 'OTH';

/** The schemes BR-KSA-14 accepts, in the order it asks for them. */
export const BUYER_ID_SCHEMES: readonly BuyerIdScheme[] = [
  'TIN',
  'CRN',
  'MOM',
  'MLS',
  '700',
  'SAG',
  'NAT',
  'GCC',
  'IQA',
  'PAS',
  'OTH',
];

export interface ZatcaBuyerParty {
  readonly name: string;
  readonly vatNumber?: string;
  readonly nationalAddress?: NationalAddress;
  /** Commercial registration number or another ID ZATCA accepts in its place. */
  readonly registrationNumber?: string;
  /**
   * The buyer's identification with the scheme that says what it is (BT-46 with
   * BT-46-1). Preferred over `registrationNumber`, which can only ever mean a
   * commercial register: a buyer identified by national ID, a 700 number, an
   * Iqama or a passport sent as a CRN is a different identity on the document.
   */
  readonly identification?: { readonly scheme: BuyerIdScheme; readonly value: string };
}

/**
 * How far a branch has got through onboarding.
 *
 * Onboarding is resumable: a branch that generated a CSR and stopped can come
 * back with an OTP and continue, without reissuing the key or the request. The
 * state is stored rather than inferred so a half-onboarded branch is visible to
 * the master panel instead of looking unconfigured.
 */
export type OnboardingStep =
  | 'not-started'
  | 'csr-generated'
  | 'compliance-issued'
  | 'compliance-checked'
  | 'production-issued';

/**
 * The platform-owned switch plus a branch's own configuration.
 *
 * The unit is the **branch**, not the tenant: the invoice counter value and the
 * previous-invoice hash are a chain, and two branches sharing one chain collide
 * as soon as either is offline, which for this product is normal. A branch has
 * its own sequence, its own certificate and its own previous hash.
 *
 * `enabled` is written only by the master panel (docs/Zatca.md §2). A tenant can
 * read it and configure everything else, but the API refuses to let a tenant
 * change it: the integration carries a cost the platform carries.
 */
export interface ZatcaSettings {
  readonly companyId: string;
  readonly branchId: string;
  readonly enabled: boolean;
  readonly environment: ZatcaEnvironment;
  /** Default document type for this branch's sales. */
  readonly invoiceKind: InvoiceKind;
  /**
   * The invoice types the CSR declares: 1000 standard only, 0100 simplified only,
   * 1100 both. ZATCA issues no production certificate until every declared type
   * has been exercised in the compliance pass, so this decides how many sample
   * documents onboarding owes.
   */
  readonly invoiceTypeFlags: string;
  /** EGS unit identity, in ZATCA's `1-…|2-…|3-…` form. Unique per branch. */
  readonly egsSerial: string;
  readonly seller: ZatcaParty;
  /** Branch name printed on the invoice and used as the CSR `OU`. */
  readonly branchName: string;
  /** Solution name used in the EGS serial, e.g. the product's own name. */
  readonly solutionName: string;
  readonly modelVersion: string;
  /** Where this branch has got to in onboarding. */
  readonly onboarding: OnboardingStep;
  /** Last invoice counter value handed out by this branch, 0 before the first. */
  readonly lastInvoiceCounter: number;
  /** Set when the platform enabled the integration; for the audit trail. */
  readonly enabledAt?: string;
  readonly enabledBy?: string;
  readonly updatedAt?: string;
}

/**
 * A branch as the master panel lists it.
 *
 * The panel needs to see onboarding per branch rather than one flag for the
 * whole client: a tenant whose second branch never finished onboarding is a
 * tenant whose second branch cannot submit, and that has to be visible before an
 * inspector finds it.
 */
export interface ZatcaBranchSummary {
  readonly branchId: string;
  readonly branchName: string;
  readonly enabled: boolean;
  readonly environment: ZatcaEnvironment;
  readonly onboarding: OnboardingStep;
  /** True once a production certificate is held. */
  readonly live: boolean;
  readonly lastInvoiceCounter: number;
  /** Invoices issued but not yet accepted by ZATCA. */
  readonly pendingInvoices: number;
  readonly rejectedInvoices: number;
}

/** One invoice line, in halalas (integer minor units, never a float). */
export interface ZatcaInvoiceLine {
  readonly id: string;
  readonly name: string;
  readonly quantity: number;
  /**
   * The unit the quantity is counted in, as the shop names it ("kg", "piece") or
   * as a UN/ECE code ("KGM"). Mapped by `lineUnitCode`; a decimal quantity with
   * no unit is refused rather than sent as pieces.
   */
  readonly unit?: string;
  /** Unit price excluding VAT, in halalas. */
  readonly unitPriceHalalas: number;
  /** Line total excluding VAT, in halalas. */
  readonly lineExtensionHalalas: number;
  /** VAT rate as a percentage: 15, 5 or 0. */
  readonly vatRate: number;
  /** VAT amount for the line, in halalas. */
  readonly vatHalalas: number;
  /** ZATCA VAT category code: `S` standard, `Z` zero-rated, `E` exempt. */
  readonly taxCategory: 'S' | 'Z' | 'E';
}

/** Invoice totals, in halalas. */
export interface ZatcaTotals {
  /** Sum of line extensions, i.e. the amount before VAT. */
  readonly taxExclusiveHalalas: number;
  /** Total VAT (BT-110). */
  readonly taxHalalas: number;
  /** Amount including VAT (BT-112). */
  readonly taxInclusiveHalalas: number;
  /** Amount due (BT-115). */
  readonly payableHalalas: number;
  /** Document-level discount, when the sale had one. */
  readonly allowanceHalalas?: number;
}

/** Everything needed to issue one invoice, before it is signed. */
export interface ZatcaInvoiceInput {
  readonly kind: InvoiceKind;
  /** Sequential invoice number the tenant's books use (cbc:ID). */
  readonly invoiceNumber: string;
  /** Invoice UUID; ZATCA identifies the document by it on every call. */
  readonly uuid: string;
  /** Issue instant, ISO 8601 with offset. */
  readonly issuedAt: string;
  /** IANA zone the issue date/time are printed in; ZATCA expects Riyadh. */
  readonly timeZone: string;
  /** Invoice counter value: strictly increasing per EGS unit. */
  readonly invoiceCounterValue: number;
  /** Base64 hash of the previous invoice from this EGS unit. */
  readonly previousInvoiceHash: string;
  readonly currencyCode: string;
  readonly seller: ZatcaParty;
  readonly buyer?: ZatcaBuyerParty;
  readonly lines: readonly ZatcaInvoiceLine[];
  readonly totals: ZatcaTotals;
  /** UN/ECE 4461 payment means code; cash is `10`. */
  readonly paymentMeansCode?: string;
  /** Optional note printed on the invoice. */
  readonly notes?: readonly string[];
  /** Credit or debit note reference, when this document corrects another. */
  readonly billingReference?: { readonly invoiceNumber: string; readonly uuid: string };
  /** Invoice, credit note or debit note. Defaults to an invoice. */
  readonly documentType?: DocumentType;
  /** Why the document exists, in the tenant's words; printed on notes. */
  readonly reason?: string;
}

/** A signed invoice: the bytes ZATCA receives, plus what they commit to. */
export interface SignedInvoice {
  /** The complete UBL XML, including the signature and the QR. */
  readonly xml: string;
  /** Base64 SHA-256 of the canonicalised invoice; the ZATCA `invoiceHash`. */
  readonly invoiceHash: string;
  /** Base64 TLV payload printed as the QR code. */
  readonly qr: string;
  /** Base64 DER ECDSA signature, as carried in `ds:SignatureValue`. */
  readonly signature: string;
}

/** What verification of a stored invoice found. */
export interface InvoiceVerification {
  readonly valid: boolean;
  /** Hash recomputed from the stored XML. */
  readonly invoiceHash: string;
  /** The digest the signature block claims. */
  readonly signedHash: string;
  readonly qrMatches: boolean;
  /** Human-readable reasons the invoice does not verify; empty when it does. */
  readonly problems: readonly string[];
}

/** The first previous-invoice-hash value, used for an EGS unit's first invoice. */
export const ZERO_PREVIOUS_INVOICE_HASH = 'X+zrZv/IbzjZUnhsbWlsecLbwjndTpG0ZynXOif7V+k=';

/**
 * Invoice counter values may have gaps.
 *
 * More than one till submits against one branch's chain, so numbers are handed
 * out and some are never used: a sale voided before it was recorded, a terminal
 * that took a number and died. ZATCA tolerates the gaps; what it does not
 * tolerate is a number that repeats or goes backwards. So the rule is
 * monotonic, not gapless, and nothing here should try to enforce gaplessness.
 */
export function isNextInvoiceCounterAcceptable(previous: number, next: number): boolean {
  return Number.isInteger(next) && next > previous;
}

/** Rounding and limits ZATCA enforces, kept here so callers share one copy. */
export const ZATCA_LIMITS = {
  /** VAT registration numbers are exactly 15 digits. */
  vatNumberLength: 15,
  /** The QR payload must stay inside this many base64 characters. */
  qrMaxCharacters: 700,
  /** Reporting window for a simplified invoice, in hours. */
  simplifiedReportingWindowHours: 24,
} as const;
