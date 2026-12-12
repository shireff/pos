/**
 * What the authority reads as the unit on a line.
 *
 * The defect this holds shut: every line went out as PCE, so a weighed line of
 * 1.25 kg told ZATCA "1.25 pieces". A wrong unit code is a false statement on a
 * tax document, not a formatting detail.
 */
import { describe, expect, it } from 'vitest';
import { lineUnitCode, unitCodeFor } from './units';

describe('unit codes', () => {
  it('maps the units a shop actually uses', () => {
    expect(unitCodeFor('kg')).toBe('KGM');
    expect(unitCodeFor('Kilogram')).toBe('KGM');
    expect(unitCodeFor('g')).toBe('GRM');
    expect(unitCodeFor('l')).toBe('LTR');
    expect(unitCodeFor('ml')).toBe('MLT');
    expect(unitCodeFor('piece')).toBe('PCE');
    expect(unitCodeFor('box')).toBe('BX');
    expect(unitCodeFor('pack')).toBe('PK');
  });

  it('passes a code through when the caller already holds one', () => {
    expect(unitCodeFor('KGM')).toBe('KGM');
    expect(unitCodeFor('PCE')).toBe('PCE');
  });

  it('returns null for a unit it does not know, rather than guessing', () => {
    expect(unitCodeFor('scoop')).toBeNull();
    expect(unitCodeFor('')).toBeNull();
    expect(unitCodeFor(undefined)).toBeNull();
  });
});

describe('the unit on an invoice line', () => {
  it('sends the weighed line’s own unit instead of pieces', () => {
    expect(lineUnitCode({ id: '1', quantity: 1.25, unit: 'kg' })).toBe('KGM');
  });

  it('still sends pieces for a whole-number line with no unit', () => {
    expect(lineUnitCode({ id: '1', quantity: 3 })).toBe('PCE');
  });

  it('refuses a decimal quantity with no unit rather than calling it pieces', () => {
    expect(() => lineUnitCode({ id: '2', quantity: 1.25 })).toThrow(/no unit of measure/);
  });

  it('refuses a unit nobody recognises instead of falling back to pieces', () => {
    expect(() => lineUnitCode({ id: '3', quantity: 1.5, unit: 'scoop' })).toThrow(/no unit of measure/);
  });
});
