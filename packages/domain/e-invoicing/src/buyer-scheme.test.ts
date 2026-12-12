/**
 * The buyer's identification travels with its scheme.
 *
 * BR-KSA-14: a buyer who is not VAT registered is identified by one of ZATCA's
 * schemes, and the scheme says which document the number came from. The same
 * digits sent under the wrong scheme describe a different document, and a buyer
 * identified by national ID sent as a commercial registration is a false
 * statement on a tax invoice.
 */
import { describe, expect, it } from 'vitest';
import {
  BUYER_ID_SCHEMES,
  buildInvoiceDocument,
  childOf,
  findAll,
  parseXml,
  serializeDocument,
  textContent,
  type ZatcaInvoiceInput,
} from './index';

const seller = {
  name: 'Nady Market',
  vatNumber: '310975123400003',
  nationalAddress: {
    buildingNumber: '1234',
    streetName: 'King Fahd Road',
    district: 'Al Olaya',
    city: 'Riyadh',
    postalCode: '12211',
    additionalNumber: '5678',
    countryCode: 'SA',
  },
};

function standardInvoice(overrides: Partial<ZatcaInvoiceInput> = {}): ZatcaInvoiceInput {
  return {
    kind: 'standard',
    invoiceNumber: 'INV-1',
    uuid: '8f0e1c1a-2b3d-4c5e-8f90-a1b2c3d4e5f6',
    issuedAt: '2026-12-12T10:00:00+03:00',
    timeZone: 'Asia/Riyadh',
    invoiceCounterValue: 1,
    previousInvoiceHash: 'X+zrZv/IbzjZUnhsbWlsecLbwjndTpG0ZynXOif7V+k=',
    currencyCode: 'SAR',
    seller,
    buyer: {
      name: 'Buyer Co',
      nationalAddress: {
        buildingNumber: '2322',
        streetName: 'Olaya Street',
        district: 'Al Olaya',
        city: 'Riyadh',
        postalCode: '12211',
        countryCode: 'SA',
      },
    },
    lines: [
      {
        id: '1',
        name: 'Milk',
        quantity: 1,
        unitPriceHalalas: 1000,
        lineExtensionHalalas: 1000,
        vatRate: 15,
        vatHalalas: 150,
        taxCategory: 'S',
      },
    ],
    totals: { taxExclusiveHalalas: 1000, taxHalalas: 150, taxInclusiveHalalas: 1150, payableHalalas: 1150 },
    ...overrides,
  };
}

function buyerIdOf(xml: string): { scheme?: string; value?: string } | null {
  const root = parseXml(xml);
  const customer = childOf(root, 'cac:AccountingCustomerParty');
  if (!customer) return null;
  const identification = findAll(customer, 'cac:PartyIdentification')[0];
  if (!identification) return null;
  const id = childOf(identification, 'cbc:ID');
  return { scheme: id?.attributes?.schemeID, value: textContent(id) };
}

describe('the buyer identification carries its scheme', () => {
  it('sends a national ID as NAT, not as a commercial registration', () => {
    const xml = serializeDocument(
      buildInvoiceDocument(
        standardInvoice({
          buyer: {
            ...standardInvoice().buyer!,
            identification: { scheme: 'NAT', value: '1234567890' },
          },
        }),
      ),
    );
    expect(buyerIdOf(xml)).toEqual({ scheme: 'NAT', value: '1234567890' });
  });

  it('sends a 700 number under 700, which is a different document from a CRN', () => {
    const xml = serializeDocument(
      buildInvoiceDocument(
        standardInvoice({
          buyer: {
            ...standardInvoice().buyer!,
            identification: { scheme: '700', value: '7001234567' },
          },
        }),
      ),
    );
    expect(buyerIdOf(xml)?.scheme).toBe('700');
  });

  it('still sends a bare registration number as CRN, so old records keep working', () => {
    const xml = serializeDocument(
      buildInvoiceDocument(
        standardInvoice({
          buyer: { ...standardInvoice().buyer!, registrationNumber: '1010123456' },
        }),
      ),
    );
    expect(buyerIdOf(xml)).toEqual({ scheme: 'CRN', value: '1010123456' });
  });

  it('prefers the explicit identification over the bare registration number', () => {
    const xml = serializeDocument(
      buildInvoiceDocument(
        standardInvoice({
          buyer: {
            ...standardInvoice().buyer!,
            registrationNumber: '1010123456',
            identification: { scheme: 'IQA', value: '2345678901' },
          },
        }),
      ),
    );
    expect(buyerIdOf(xml)?.scheme).toBe('IQA');
  });

  it('names every scheme ZATCA accepts, in its order', () => {
    expect(BUYER_ID_SCHEMES).toEqual([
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
    ]);
  });
});
