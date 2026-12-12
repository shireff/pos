import { describe, expect, it } from 'vitest';
import { kindLabelFor } from './labels';

describe('the header chip on a fiscal document', () => {
  it('names a credit note and a debit note in both languages', () => {
    expect(kindLabelFor('credit-note', 'ar')).toBe('إشعار دائن');
    expect(kindLabelFor('credit-note', 'en')).toBe('Credit note');
    expect(kindLabelFor('debit-note', 'ar')).toBe('إشعار مدين');
    expect(kindLabelFor('debit-note', 'en')).toBe('Debit note');
  });

  it('leaves an invoice to the sheet’s own default', () => {
    expect(kindLabelFor('invoice')).toBeNull();
    expect(kindLabelFor(undefined)).toBeNull();
  });
});
