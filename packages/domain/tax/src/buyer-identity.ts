/**
 * Who the buyer is, as a tax invoice has to name them (docs/Buyer_Identity.md).
 *
 * A standard (B2B) tax invoice is a document about a named buyer. Both tax
 * authorities this product supports refuse a standard invoice that does not
 * identify the receiver, and a shop that fills the gap with a placeholder has
 * issued a false document: the buyer cannot deduct the tax, and the shop cannot
 * defend the paper. So the buyer's registered identity is a value object, the
 * rule for what each market requires of it lives here rather than in a screen,
 * and a sale that cannot satisfy the rule is refused before anything is printed.
 *
 * A simplified (B2C) invoice requires nothing from the buyer in either market.
 * ZATCA's Detailed Guideline (§2.3) says a simplified tax invoice "does not
 * generally include the buyer's details", and ETA's simplified receipt leaves
 * the receiver optional. A shop may still record a customer for its own reasons
 * (loyalty, credit); that is not a reason to demand a tax number at the counter.
 *
 * Sources, read from the authorities' own documents:
 *  - Egypt: ETA e-invoicing SDK, Invoice v1.0, "Receiver" and "Receiver Address".
 *    The receiver carries `type` (B business, P natural person, F foreigner),
 *    `id` (registration number for a business in Egypt, national ID for a
 *    resident, the foreign company's VAT ID for a foreign buyer), `name` and an
 *    `address` of country, governorate, region/city, street and building number.
 *    Those three are optional only for a person buyer below the threshold the
 *    Authority sets, which a standard B2B invoice never is.
 *    https://sdk.invoicing.eta.gov.eg/documents/invoice-v1-0/
 *  - Saudi Arabia: ZATCA, Controls, Requirements, Technical Specifications and
 *    Procedural Rules for Implementing the E-Invoicing Regulation (Decision No.
 *    62738), Annex (2), §5 "Buyer Identification": 5.1 name mandatory, 5.2
 *    address mandatory, 5.3 VAT registration number required, 5.4 an additional
 *    buyer ID (TIN, CR, MOMRA licence, MLSD licence, 700 number, SAGIA licence,
 *    national ID, GCC ID, Iqama, passport) required when the buyer is not VAT
 *    registered.
 *    https://zatca.gov.sa/en/E-Invoicing/Introduction/LawsAndRegulations/Documents/E-Invoicing%20Implementation%20Resolution_EN.pdf
 */

/** The markets the product issues tax documents in (one list per market, see exemptions/types). */
import type { TaxMarket } from './exemptions/types';
export type { TaxMarket };

/**
 * What kind of buyer this is, in the vocabulary both authorities use.
 *
 * A business is a registered entity and is identified by its registration; a
 * resident individual by a national ID; a foreign buyer by its own country's
 * VAT ID. The distinction is not cosmetic: it decides which identifier the
 * invoice has to carry.
 */
export type BuyerType = 'business' | 'individual' | 'foreign';

/**
 * How the document is issued to the tax authority.
 *
 * `standard` is the B2B tax invoice that names the buyer and is cleared (Saudi)
 * or registered (Egypt) against them. `simplified` is the B2C receipt that
 * names only the seller. The names match ZATCA's, because the product's
 * e-invoicing vocabulary already uses them.
 */
export type InvoiceKind = 'standard' | 'simplified';

/** A postal address in the shape both authorities' schemas take. */
export interface PostalAddress {
  /** ISO 3166-1 alpha-2 country code, e.g. `EG`. */
  readonly countryCode: string;
  /** Egyptian governorate; ETA's `governate`. */
  readonly governorate?: string | null;
  /** City or region/city; ETA's `regionCity`, ZATCA's `CityName`. */
  readonly city?: string | null;
  /** Saudi district; part of ZATCA's national address. */
  readonly district?: string | null;
  readonly street?: string | null;
  readonly buildingNumber?: string | null;
  readonly postalCode?: string | null;
  /** Saudi four-digit additional number, when the address has one. */
  readonly additionalNumber?: string | null;
}

/**
 * The buyer's registered identity.
 *
 * Held on the customer record and copied onto the sale at the moment it
 * completes, so an invoice issued today still names the buyer as they were
 * today even after the customer record is edited.
 */
export interface BuyerIdentity {
  /** Registered name of the company, or the person's full name. */
  readonly name: string;
  readonly type: BuyerType;
  /**
   * VAT registration number (Saudi) or registration number (Egypt). Optional on
   * the record, because most retail customers have none; required by the market
   * rule when the buyer is a registered business on a standard invoice.
   */
  readonly taxRegistrationNumber?: string | null;
  /**
   * Commercial register number. Egypt does not put it in the e-invoice receiver
   * structure, and ZATCA accepts it as the additional ID of a buyer who is not
   * VAT registered; Egyptian shops print it beside the tax number because their
   * customers expect it. Optional everywhere, never a placeholder.
   */
  readonly commercialRegisterNumber?: string | null;
  /** National ID, for an individual buyer in Egypt or a non-VAT buyer in Saudi Arabia. */
  readonly nationalId?: string | null;
  readonly address?: PostalAddress | null;
}

/**
 * The buyer identity as a caller supplies it.
 *
 * The name and type are filled by the record that holds it (the customer's own
 * name, and a business by default), so a screen or an API body can send only the
 * identifiers it has. What is stored is always a `BuyerIdentity`.
 */
export interface BuyerIdentityInput {
  readonly name?: string;
  readonly type?: BuyerType;
  readonly taxRegistrationNumber?: string | null;
  readonly commercialRegisterNumber?: string | null;
  readonly nationalId?: string | null;
  readonly address?: PostalAddress | null;
}

/** A field of the buyer identity the rule can complain about. */
export type BuyerIdentityField =
  | 'name'
  | 'type'
  | 'taxRegistrationNumber'
  | 'commercialRegisterNumber'
  | 'nationalId'
  | 'address';

/** One reason the buyer identity is not enough to issue this document. */
export interface BuyerIdentityProblem {
  readonly field: BuyerIdentityField;
  /** What is missing or wrong, in the words the API hands back. */
  readonly message: string;
}

/** What the caller knows about the document being issued. */
export interface BuyerRequirementContext {
  readonly market: TaxMarket;
  readonly kind: InvoiceKind;
  /**
   * The seller's own tax number, when known. Both authorities refuse a document
   * whose receiver is the issuer, and that is worth catching at the counter
   * rather than at submission.
   */
  readonly sellerTaxNumber?: string | null;
  /**
   * The VAT exemption the invoice is issued under, when it carries one.
   *
   * BR-KSA-49: an invoice with VATEX-SA-EDU (private education) or VATEX-SA-HEA
   * (private healthcare) must identify the buyer by national ID, scheme NAT,
   * whether or not the buyer holds a VAT number. The exemption narrows the
   * buyer's identity rather than relaxing it.
   */
  readonly exemptionReason?: string | null;
}

/** The exemption reasons that narrow the buyer's identification to a national ID. */
export const NATIONAL_ID_EXEMPTIONS: readonly string[] = ['VATEX-SA-EDU', 'VATEX-SA-HEA'];

/** True when this kind of document has to name the buyer. */
export function requiresBuyerIdentity(kind: InvoiceKind): boolean {
  return kind === 'standard';
}

/** A trimmed value, or null when it is absent or blank. */
function present(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Digits only, after removing the spaces and dashes people type into a form.
 *
 * The registration number itself is not length-checked for Egypt: the Authority
 * publishes no fixed length for the receiver id in its SDK, and a POS that
 * rejects a number the Authority accepts is a shop that cannot bill a customer.
 * The shape (digits) is checked so an obviously wrong entry is caught here.
 */
export function normaliseRegistrationNumber(value: string): string {
  return value.replace(/[\s-]/g, '');
}

/** True when `value` is a Saudi VAT number: 15 digits, starting and ending with 3. */
export function isSaudiVatNumber(value: string): boolean {
  return /^3\d{13}3$/.test(normaliseRegistrationNumber(value));
}

/** Why a Saudi VAT number is refused, or null when it is well-formed. */
export function saudiVatNumberProblem(value: string): string | null {
  const digits = normaliseRegistrationNumber(value);
  if (!/^\d+$/.test(digits)) return 'A Saudi VAT number contains digits only.';
  if (digits.length !== 15) return 'A Saudi VAT number is 15 digits.';
  if (!digits.startsWith('3')) return 'A Saudi VAT number starts with 3.';
  if (!digits.endsWith('3')) return 'A Saudi VAT number ends with 3.';
  return null;
}

/** True when the address has the fields the market's schema marks mandatory. */
function addressProblems(
  address: PostalAddress | null | undefined,
  market: TaxMarket,
): BuyerIdentityProblem[] {
  const problems: BuyerIdentityProblem[] = [];
  const require = (value: string | null | undefined, what: string): void => {
    if (!present(value)) {
      problems.push({ field: 'address', message: `The buyer's address needs the ${what}.` });
    }
  };

  require(address?.countryCode, 'country');
  require(address?.city, 'city');
  require(address?.street, 'street');
  require(address?.buildingNumber, 'building number');
  if (market === 'EG') {
    require(address?.governorate, 'governorate');
  } else {
    require(address?.district, 'district');
    require(address?.postalCode, 'postal code');
  }
  return problems;
}

/**
 * What is missing before this buyer can be named on this document.
 *
 * Empty means the document may be issued. Every problem names the field and says
 * what to fix, because the person who can fix it is the cashier standing in
 * front of the customer, not a log reader.
 */
export function buyerIdentityProblems(
  buyer: BuyerIdentity | null | undefined,
  context: BuyerRequirementContext,
): BuyerIdentityProblem[] {
  if (!requiresBuyerIdentity(context.kind)) return [];

  const problems: BuyerIdentityProblem[] = [];
  const name = present(buyer?.name);
  if (!name) {
    problems.push({ field: 'name', message: 'A standard tax invoice needs the buyer’s registered name.' });
  }

  const taxNumber = present(buyer?.taxRegistrationNumber);
  const commercialRegister = present(buyer?.commercialRegisterNumber);
  const nationalId = present(buyer?.nationalId);
  const type: BuyerType = buyer?.type ?? 'business';

  if (context.market === 'EG') {
    // ETA identifies the receiver by its registration number (a business), the
    // holder's national ID (a resident) or the company's VAT ID abroad.
    if (type === 'business' && !taxNumber) {
      problems.push({
        field: 'taxRegistrationNumber',
        message: 'A standard tax invoice to a business needs the buyer’s tax registration number.',
      });
    }
    if (type === 'individual' && !nationalId) {
      problems.push({
        field: 'nationalId',
        message: 'A standard tax invoice to an individual needs the buyer’s national ID.',
      });
    }
    if (type === 'foreign' && !taxNumber) {
      problems.push({
        field: 'taxRegistrationNumber',
        message: 'A standard tax invoice to a foreign buyer needs that company’s VAT ID.',
      });
    }
    if (taxNumber && !/^\d+$/.test(normaliseRegistrationNumber(taxNumber))) {
      problems.push({
        field: 'taxRegistrationNumber',
        message: 'The buyer’s tax registration number contains digits only.',
      });
    }
  } else {
    // ZATCA: the VAT number when the buyer is registered, otherwise one of the
    // additional IDs. A commercial register number is the one a Saudi business
    // that is not in VAT has, and the one this product captures.
    if (taxNumber) {
      const problem = saudiVatNumberProblem(taxNumber);
      if (problem) problems.push({ field: 'taxRegistrationNumber', message: `The buyer’s VAT number is not valid: ${problem}` });
    } else if (!commercialRegister && !nationalId) {
      problems.push({
        field: 'taxRegistrationNumber',
        message:
          'A standard tax invoice in Saudi Arabia needs the buyer’s VAT number, or a commercial register number or national ID when the buyer is not VAT registered.',
      });
    }
  }

  if (
    context.market !== 'EG' &&
    context.exemptionReason &&
    NATIONAL_ID_EXEMPTIONS.includes(context.exemptionReason) &&
    !nationalId
  ) {
    problems.push({
      field: 'nationalId',
      message: `An invoice under ${context.exemptionReason} must identify the buyer by national ID: ZATCA requires it with scheme NAT (BR-KSA-49).`,
    });
  }

  problems.push(...addressProblems(buyer?.address, context.market));

  const seller = present(context.sellerTaxNumber);
  if (seller && taxNumber && normaliseRegistrationNumber(seller) === normaliseRegistrationNumber(taxNumber)) {
    problems.push({
      field: 'taxRegistrationNumber',
      message: 'The buyer’s tax number is the shop’s own: a tax invoice cannot be issued to the seller.',
    });
  }

  return problems;
}

/** True when the buyer may be named on this document. */
export function isBuyerIdentityComplete(
  buyer: BuyerIdentity | null | undefined,
  context: BuyerRequirementContext,
): boolean {
  return buyerIdentityProblems(buyer, context).length === 0;
}

/** A trimmed address, or null when every field is blank. */
function normaliseAddress(address: PostalAddress | null | undefined): PostalAddress | null {
  if (!address) return null;
  const cleaned: PostalAddress = {
    countryCode: (address.countryCode ?? '').trim().toUpperCase(),
    governorate: present(address.governorate),
    city: present(address.city),
    district: present(address.district),
    street: present(address.street),
    buildingNumber: present(address.buildingNumber),
    postalCode: present(address.postalCode),
    additionalNumber: present(address.additionalNumber),
  };
  const empty = Object.values(cleaned).every((value) => value === null || value === '');
  return empty ? null : cleaned;
}

/**
 * The buyer identity as it should be stored: trimmed, empty strings dropped to
 * null, and absent entirely when the shop recorded nothing.
 *
 * Empty strings are the failure mode this removes. A record with
 * `taxRegistrationNumber: ''` looks populated to a truthiness check on one path
 * and empty to a `!== null` check on another, and the two disagree exactly when
 * an invoice is being issued.
 */
export function normaliseBuyerIdentity(buyer: BuyerIdentityInput | null | undefined): BuyerIdentity | null {
  if (!buyer) return null;
  const cleaned: BuyerIdentity = {
    name: (buyer.name ?? '').trim(),
    type: buyer.type ?? 'business',
    taxRegistrationNumber: present(buyer.taxRegistrationNumber),
    commercialRegisterNumber: present(buyer.commercialRegisterNumber),
    nationalId: present(buyer.nationalId),
    address: normaliseAddress(buyer.address),
  };
  const hasIdentity =
    cleaned.name !== '' ||
    cleaned.taxRegistrationNumber !== null ||
    cleaned.commercialRegisterNumber !== null ||
    cleaned.nationalId !== null ||
    cleaned.address !== null;
  return hasIdentity ? cleaned : null;
}
