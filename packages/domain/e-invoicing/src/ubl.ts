/**
 * The UBL 2.1 invoice ZATCA expects, built as a tree (docs/Zatca.md §4).
 *
 * Element order is not cosmetic: ZATCA validates against the UBL schema, and the
 * schema's `sequence` groups reject a document whose children are out of order.
 * So the tree is assembled in the schema's own order, and the signature and QR
 * are inserted into it afterwards by `invoice.ts` at the positions the schema
 * gives them.
 *
 * Every amount is written from integer halalas, and the totals are checked to
 * balance before the document is returned: a sale whose lines and totals
 * disagree produces a document ZATCA rejects with BR-CO-15, and the shop would
 * only learn that after the customer had gone.
 */
import { formatHalalas } from './money';
import { lineUnitCode } from './units';
import type { NationalAddress, ZatcaBuyerParty, ZatcaInvoiceInput, ZatcaParty } from './types';
import { DOCUMENT_TYPE_CODES, ZATCA_LIMITS } from './types';
import { childText, textContent, type XmlElement, type XmlNode } from './xml';

/** The namespaces every ZATCA document declares on its root element. */
export const UBL_NAMESPACES = {
  xmlns: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
  'xmlns:cac': 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  'xmlns:cbc': 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
  'xmlns:ext': 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
} as const;

/** Namespaces the signature block declares on its own elements. */
export const SIGNATURE_NAMESPACES = {
  'xmlns:sig': 'urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2',
  'xmlns:sac': 'urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2',
  'xmlns:sbc': 'urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2',
  'xmlns:ds': 'http://www.w3.org/2000/09/xmldsig#',
  'xmlns:xades': 'http://uri.etsi.org/01903/v1.3.2#',
} as const;

/** The four-digit invoice type code's `name` attribute. */
export function invoiceTypeName(input: Pick<ZatcaInvoiceInput, 'kind'>): string {
  // First two digits: 01 tax invoice, 02 simplified tax invoice. The remaining
  // four are the transaction flags, all zero for an ordinary sale.
  return input.kind === 'standard' ? '0100000' : '0200000';
}

/** UBL `ProfileID`: clearance for standard invoices, reporting for simplified. */
export function profileId(kind: ZatcaInvoiceInput['kind']): string {
  return kind === 'standard' ? 'clearance:1.0' : 'reporting:1.0';
}

/**
 * Splits an instant into the UBL issue date and time in the invoice's own zone.
 *
 * Built from `formatToParts` so the digits do not depend on the host's locale
 * data: the same sale prints the same date on a desktop, an Android tablet and a
 * server.
 */
export function invoiceDateTime(issuedAt: string, timeZone: string): { date: string; time: string; timestamp: string } {
  const instant = new Date(issuedAt);
  if (Number.isNaN(instant.getTime())) throw new Error(`invoiceDateTime: "${issuedAt}" is not a valid instant`);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(instant);
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '00';
  const date = `${pick('year')}-${pick('month')}-${pick('day')}`;
  const time = `${pick('hour')}:${pick('minute')}:${pick('second')}`;
  // ZATCA's own samples carry the local time with a trailing Z, and the QR's
  // tag 3 uses the same instant. Both are built from this one string.
  return { date, time, timestamp: `${date}T${time}Z` };
}

function element(name: string, text?: string, attributes?: Record<string, string>): XmlElement {
  // An empty string is treated as absent: `<x></x>` and `<x/>` are the same
  // element to a canonicaliser, so carrying the difference only makes a
  // serialised document differ from its own re-serialisation.
  return text === undefined || text === '' ? { name, attributes } : { name, attributes, text };
}

function amount(name: string, halalas: number, currency: string): XmlElement {
  return element(name, formatHalalas(halalas), { currencyID: currency });
}

function postalAddress(address: NationalAddress | undefined, city: string): XmlElement {
  const children: XmlNode[] = [];
  if (address) {
    children.push(element('cbc:StreetName', address.streetName));
    children.push(element('cbc:BuildingNumber', address.buildingNumber));
    children.push(element('cbc:PlotIdentification', address.district));
    children.push(element('cbc:CitySubdivisionName', address.district));
    children.push(element('cbc:CityName', address.city));
    children.push(element('cbc:PostalZone', address.postalCode));
    if (address.additionalNumber) children.push(element('cbc:AdditionalStreetName', address.additionalNumber));
  } else {
    children.push(element('cbc:CityName', city));
  }
  children.push(
    { name: 'cac:Country', children: [element('cbc:IdentificationCode', address?.countryCode ?? 'SA')] },
  );
  return { name: 'cac:PostalAddress', children };
}

function party(name: string, party: ZatcaParty | ZatcaBuyerParty, branchName: string): XmlElement {
  const children: XmlNode[] = [{ name: 'cac:Party', children: [
    // The scheme travels with the number: BR-KSA-14 refuses an identification
    // without one, and the wrong one describes a different document than the one
    // the buyer actually holds.
    ...('identification' in party && party.identification
      ? [
          {
            name: 'cac:PartyIdentification',
            children: [element('cbc:ID', party.identification.value, { schemeID: party.identification.scheme })],
          },
        ]
      : party.registrationNumber
        ? [{ name: 'cac:PartyIdentification', children: [element('cbc:ID', party.registrationNumber, { schemeID: 'CRN' })] }]
        : []),
    postalAddress(party.nationalAddress, branchName),
    ...(party.vatNumber
      ? [
          {
            name: 'cac:PartyTaxScheme',
            children: [
              element('cbc:CompanyID', party.vatNumber),
              { name: 'cac:TaxScheme', children: [element('cbc:ID', 'VAT')] },
            ],
          },
        ]
      : []),
    { name: 'cac:PartyLegalEntity', children: [element('cbc:RegistrationName', party.name)] },
  ] }];
  return { name, children };
}

function taxCategory(id: string, rate: number): XmlElement {
  return {
    name: 'cac:TaxCategory',
    children: [
      element('cbc:ID', id),
      element('cbc:Percent', formatHalalas(rate * 100)),
      { name: 'cac:TaxScheme', children: [element('cbc:ID', 'VAT')] },
    ],
  };
}

/** Groups lines by VAT rate so one TaxSubtotal covers each rate. */
function taxSubtotals(input: ZatcaInvoiceInput): XmlElement[] {
  const groups = new Map<string, { category: string; rate: number; base: number; tax: number }>();
  for (const line of input.lines) {
    const key = `${line.taxCategory}:${line.vatRate}`;
    const existing = groups.get(key) ?? { category: line.taxCategory, rate: line.vatRate, base: 0, tax: 0 };
    existing.base += line.lineExtensionHalalas;
    existing.tax += line.vatHalalas;
    groups.set(key, existing);
  }
  return [...groups.values()].map((group) => ({
    name: 'cac:TaxSubtotal',
    children: [
      amount('cbc:TaxableAmount', group.base, input.currencyCode),
      amount('cbc:TaxAmount', group.tax, input.currencyCode),
      taxCategory(group.category, group.rate),
    ],
  }));
}

/**
 * Checks the arithmetic ZATCA validates.
 *
 * These are the rules a shop would otherwise meet as a rejection after the sale
 * (BR-CO-10 to BR-CO-15): line amounts summing to the tax-exclusive total, VAT
 * summing to the tax total, and the payable amount equalling the total including
 * VAT.
 */
export function assertTotalsBalance(input: ZatcaInvoiceInput): void {
  if (input.lines.length === 0) throw new Error('An invoice must carry at least one line.');
  const lineSum = input.lines.reduce((sum, line) => sum + line.lineExtensionHalalas, 0);
  const vatSum = input.lines.reduce((sum, line) => sum + line.vatHalalas, 0);
  const allowance = input.totals.allowanceHalalas ?? 0;

  if (lineSum - allowance !== input.totals.taxExclusiveHalalas) {
    throw new Error(
      `The lines total ${formatHalalas(lineSum)} minus the allowance ${formatHalalas(allowance)} does not equal the tax-exclusive total ${formatHalalas(input.totals.taxExclusiveHalalas)} (BR-CO-13).`,
    );
  }
  if (vatSum !== input.totals.taxHalalas) {
    throw new Error(
      `The lines carry ${formatHalalas(vatSum)} of VAT but the invoice states ${formatHalalas(input.totals.taxHalalas)} (BR-CO-14).`,
    );
  }
  if (input.totals.taxExclusiveHalalas + input.totals.taxHalalas !== input.totals.taxInclusiveHalalas) {
    throw new Error('The total including VAT is not the tax-exclusive total plus VAT (BR-CO-15).');
  }
  if (input.totals.payableHalalas !== input.totals.taxInclusiveHalalas) {
    throw new Error('The payable amount does not equal the total including VAT (BR-CO-16).');
  }
  for (const line of input.lines) {
    if (line.quantity <= 0) throw new Error(`Line ${line.id} has a quantity of ${line.quantity}.`);
    if (line.unitPriceHalalas < 0) throw new Error(`Line ${line.id} has a negative unit price.`);
  }
}

/** Builds the invoice document without a QR or a signature. */
export function buildInvoiceDocument(input: ZatcaInvoiceInput): XmlElement {
  assertTotalsBalance(input);
  const documentType = input.documentType ?? 'invoice';
  if (documentType !== 'invoice' && !input.billingReference) {
    throw new Error(
      `A ${documentType.replace('-', ' ')} has to name the document it corrects: ZATCA matches it to the original by number and UUID.`,
    );
  }
  if (input.kind === 'standard' && !input.buyer) {
    throw new Error('A standard tax invoice needs the buyer: it is cleared against a named VAT-registered customer.');
  }

  const { date, time } = invoiceDateTime(input.issuedAt, input.timeZone);
  const children: XmlNode[] = [
    // UBLExtensions is inserted by the signing step; the placeholder keeps the
    // schema position obvious and makes the tree's shape testable unsigned.
    { name: 'ext:UBLExtensions', children: [] },
    element('cbc:ProfileID', profileId(input.kind)),
    element('cbc:ID', input.invoiceNumber),
    element('cbc:UUID', input.uuid),
    element('cbc:IssueDate', date),
    element('cbc:IssueTime', time),
    element('cbc:InvoiceTypeCode', DOCUMENT_TYPE_CODES[input.documentType ?? 'invoice'], { name: invoiceTypeName(input) }),
    ...(input.notes ?? []).map((note) => element('cbc:Note', note)),
    element('cbc:DocumentCurrencyCode', input.currencyCode),
    element('cbc:TaxCurrencyCode', input.currencyCode),
  ];

  if (input.billingReference) {
    children.push({
      name: 'cac:BillingReference',
      children: [
        {
          name: 'cac:InvoiceDocumentReference',
          children: [
            element('cbc:ID', input.billingReference.invoiceNumber),
            element('cbc:UUID', input.billingReference.uuid),
          ],
        },
      ],
    });
  }

  children.push({
    name: 'cac:AdditionalDocumentReference',
    children: [element('cbc:ID', 'ICV'), element('cbc:UUID', String(input.invoiceCounterValue))],
  });
  children.push({
    name: 'cac:AdditionalDocumentReference',
    children: [
      element('cbc:ID', 'PIH'),
      {
        name: 'cac:Attachment',
        children: [element('cbc:EmbeddedDocumentBinaryObject', input.previousInvoiceHash, { mimeCode: 'text/plain' })],
      },
    ],
  });

  children.push(party('cac:AccountingSupplierParty', input.seller, input.seller.nationalAddress?.city ?? ''));
  if (input.buyer) {
    children.push(party('cac:AccountingCustomerParty', input.buyer, input.buyer.nationalAddress?.city ?? ''));
  }

  children.push({
    name: 'cac:PaymentMeans',
    children: [element('cbc:PaymentMeansCode', input.paymentMeansCode ?? '10')],
  });

  if (input.totals.allowanceHalalas && input.totals.allowanceHalalas > 0) {
    children.push({
      name: 'cac:AllowanceCharge',
      children: [
        element('cbc:ChargeIndicator', 'false'),
        element('cbc:AllowanceChargeReason', 'discount'),
        amount('cbc:Amount', input.totals.allowanceHalalas, input.currencyCode),
      ],
    });
  }

  children.push({
    name: 'cac:TaxTotal',
    children: [
      amount('cbc:TaxAmount', input.totals.taxHalalas, input.currencyCode),
      ...taxSubtotals(input),
    ],
  });

  children.push({
    name: 'cac:LegalMonetaryTotal',
    children: [
      amount('cbc:LineExtensionAmount', input.totals.taxExclusiveHalalas + (input.totals.allowanceHalalas ?? 0), input.currencyCode),
      amount('cbc:TaxExclusiveAmount', input.totals.taxExclusiveHalalas, input.currencyCode),
      amount('cbc:TaxInclusiveAmount', input.totals.taxInclusiveHalalas, input.currencyCode),
      ...(input.totals.allowanceHalalas
        ? [amount('cbc:AllowanceTotalAmount', input.totals.allowanceHalalas, input.currencyCode)]
        : []),
      amount('cbc:PayableAmount', input.totals.payableHalalas, input.currencyCode),
    ],
  });

  for (const line of input.lines) {
    children.push({
      name: 'cac:InvoiceLine',
      children: [
        element('cbc:ID', line.id),
        element('cbc:InvoicedQuantity', String(line.quantity), { unitCode: lineUnitCode(line) }),
        amount('cbc:LineExtensionAmount', line.lineExtensionHalalas, input.currencyCode),
        {
          name: 'cac:TaxTotal',
          children: [
            amount('cbc:TaxAmount', line.vatHalalas, input.currencyCode),
            amount('cbc:RoundingAmount', line.lineExtensionHalalas + line.vatHalalas, input.currencyCode),
          ],
        },
        {
          name: 'cac:Item',
          children: [
            element('cbc:Name', line.name),
            { name: 'cac:ClassifiedTaxCategory', children: taxCategory(line.taxCategory, line.vatRate).children ?? [] },
          ],
        },
        {
          name: 'cac:Price',
          children: [amount('cbc:PriceAmount', line.unitPriceHalalas, input.currencyCode)],
        },
      ],
    });
  }

  return { name: 'Invoice', attributes: { ...UBL_NAMESPACES }, children };
}

/** Inserts the QR reference after the PIH reference, where the schema puts it. */
export function withQrReference(root: XmlElement, qr: string): XmlElement {
  const qrReference: XmlElement = {
    name: 'cac:AdditionalDocumentReference',
    children: [
      element('cbc:ID', 'QR'),
      {
        name: 'cac:Attachment',
        children: [element('cbc:EmbeddedDocumentBinaryObject', qr, { mimeCode: 'text/plain' })],
      },
    ],
  };
  const children = [...(root.children ?? [])];
  const pihIndex = children.findIndex(
    (child) => typeof child !== 'string' && child.name === 'cac:AdditionalDocumentReference' && childText(child, 'cbc:ID') === 'PIH',
  );
  children.splice(pihIndex + 1, 0, qrReference);
  return { ...root, children };
}

/** Replaces the empty UBLExtensions placeholder with the signature block. */
export function withSignatureExtension(root: XmlElement, extension: XmlElement): XmlElement {
  const children = [...(root.children ?? [])];
  const index = children.findIndex((child) => typeof child !== 'string' && child.name === 'ext:UBLExtensions');
  if (index < 0) throw new Error('withSignatureExtension: the document has no UBLExtensions element');
  children[index] = extension;
  return { ...root, children };
}

/** The QR payload carried in the document, or null when it carries none. */
export function readQrPayload(root: XmlElement): string | null {
  for (const child of root.children ?? []) {
    if (typeof child === 'string' || child.name !== 'cac:AdditionalDocumentReference') continue;
    if (childText(child, 'cbc:ID') !== 'QR') continue;
    const attachment = child.children?.find((inner) => typeof inner !== 'string' && inner.name === 'cac:Attachment');
    if (typeof attachment === 'string' || !attachment?.children) return null;
    for (const inner of attachment.children) {
      if (typeof inner !== 'string' && inner.name === 'cbc:EmbeddedDocumentBinaryObject') {
        return textContent(inner) ?? null;
      }
    }
  }
  return null;
}

/** The QR payload must fit the printed code; refuses a document that would not. */
export function assertQrFits(qr: string): void {
  if (qr.length > ZATCA_LIMITS.qrMaxCharacters) {
    throw new Error(`The QR payload is ${qr.length} characters; ZATCA allows ${ZATCA_LIMITS.qrMaxCharacters}.`);
  }
}
