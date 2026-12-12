/**
 * The buyer as the UBL document names them.
 *
 * ZATCA's Annex (2) §5 requires a standard invoice to carry the buyer's name and
 * address, a VAT registration number, and — when the buyer is not VAT
 * registered — one additional registered ID. The party builder therefore emits
 * the tax scheme only when there is a VAT number, and the commercial register
 * number as the party's identification, rather than writing a blank VAT field
 * that Fatoora would reject.
 */
import { describe, expect, it } from 'vitest';
import { buildInvoiceDocument } from './ubl';
import { findAll, textContent } from './xml';
import { ZERO_PREVIOUS_INVOICE_HASH, type ZatcaInvoiceInput } from './types';

const sale: ZatcaInvoiceInput = {
  kind: 'standard',
  invoiceNumber: 'INV-10',
  uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  issuedAt: '2026-12-12T10:00:00+03:00',
  timeZone: 'Asia/Riyadh',
  invoiceCounterValue: 4,
  previousInvoiceHash: ZERO_PREVIOUS_INVOICE_HASH,
  currencyCode: 'SAR',
  seller: { name: 'Nady Market', vatNumber: '310975123400003' },
  lines: [
    { id: '1', name: 'Coffee', quantity: 1, unitPriceHalalas: 1000, lineExtensionHalalas: 1000, vatRate: 15, vatHalalas: 150, taxCategory: 'S' },
  ],
  totals: { taxExclusiveHalalas: 1000, taxHalalas: 150, taxInclusiveHalalas: 1150, payableHalalas: 1150 },
};

function customerParty(document: ReturnType<typeof buildInvoiceDocument>) {
  return findAll(document, 'cac:AccountingCustomerParty')[0];
}

/** The text of the first descendant element with this name. */
function textIn(element: ReturnType<typeof customerParty>, name: string): string | undefined {
  return textContent(findAll(element!, name)[0]);
}

describe('the buyer on a standard tax invoice', () => {
  it('carries the VAT number of a registered buyer', () => {
    const party = customerParty(
      buildInvoiceDocument({
        ...sale,
        buyer: { name: 'Riyadh Trading Est.', vatNumber: '311111111100003' },
      }),
    );
    expect(textIn(party, 'cbc:RegistrationName')).toBe('Riyadh Trading Est.');
    expect(textIn(party, 'cbc:CompanyID')).toBe('311111111100003');
  });

  it('names a buyer who is not VAT registered by the ID ZATCA accepts instead', () => {
    const party = customerParty(
      buildInvoiceDocument({
        ...sale,
        buyer: { name: 'Al Noor Grocery', registrationNumber: '1010123456' },
      }),
    );
    expect(textIn(party, 'cbc:RegistrationName')).toBe('Al Noor Grocery');
    // No VAT scheme at all: an empty CompanyID is a malformed document, not an omission.
    expect(findAll(party!, 'cac:PartyTaxScheme')).toHaveLength(0);
    expect(textIn(party, 'cbc:ID')).toBe('1010123456');
  });

  it('still refuses a standard invoice with no buyer at all', () => {
    expect(() => buildInvoiceDocument(sale)).toThrow(/buyer/);
  });
});
