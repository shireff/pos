/**
 * When the till offers the A4 invoice (Printing.md §1.3, §9.4).
 *
 * Two separate questions, and both have to be true: the sale has to be one a
 * standard tax invoice can describe, and the person has to be allowed to print
 * one. The first is about the sale and is tested here; the second is the print
 * permission, tested beside the permission map.
 */
import { describe, expect, it } from 'vitest';
import { invoiceIssuable } from './invoice-issuable';

const buyer = { name: 'منى عبد الله', taxRegistrationNumber: '310123456700003' };

describe('invoiceIssuable', () => {
  it('offers the sheet for a standard invoice that recorded its buyer', () => {
    expect(invoiceIssuable({ invoiceKind: 'standard', buyer })).toBe(true);
  });

  it('refuses a standard invoice with no buyer, rather than printing a blank block', () => {
    // This is the defect the buyer block exists to prevent: a tax invoice that
    // names nobody is a document an inspector asks about.
    expect(invoiceIssuable({ invoiceKind: 'standard', buyer: null })).toBe(false);
    expect(invoiceIssuable({ invoiceKind: 'standard', buyer: { name: '   ' } })).toBe(false);
    expect(invoiceIssuable({ invoiceKind: 'standard' })).toBe(false);
  });

  it('refuses a simplified sale: its paper is the receipt it already printed', () => {
    expect(invoiceIssuable({ invoiceKind: 'simplified', buyer })).toBe(false);
  });

  it('treats a sale written before the distinction as simplified', () => {
    expect(invoiceIssuable({ buyer })).toBe(false);
    expect(invoiceIssuable({})).toBe(false);
  });

  it('refuses when there is no sale on screen at all', () => {
    expect(invoiceIssuable(null)).toBe(false);
    expect(invoiceIssuable(undefined)).toBe(false);
  });

  it('accepts a buyer identified by any of the recorded identifiers, not only the tax number', () => {
    expect(invoiceIssuable({ invoiceKind: 'standard', buyer: { name: 'Mona Abdallah' } })).toBe(true);
    expect(
      invoiceIssuable({ invoiceKind: 'standard', buyer: { name: 'Mona Abdallah', nationalId: '29001011234567' } }),
    ).toBe(true);
  });
});
