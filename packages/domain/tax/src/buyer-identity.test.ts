import { describe, expect, it } from 'vitest';
import {
  buyerIdentityProblems,
  isBuyerIdentityComplete,
  isSaudiVatNumber,
  normaliseBuyerIdentity,
  requiresBuyerIdentity,
  saudiVatNumberProblem,
  type BuyerIdentity,
} from './buyer-identity';

const egyptianAddress = {
  countryCode: 'EG',
  governorate: 'الجيزة',
  city: 'الدقي',
  street: 'شارع نبيل الوقاد',
  buildingNumber: '17',
};

const saudiAddress = {
  countryCode: 'SA',
  city: 'Riyadh',
  district: 'Al Olaya',
  street: 'King Fahd Road',
  buildingNumber: '7421',
  postalCode: '12211',
};

const egyptianBusiness: BuyerIdentity = {
  name: 'شركة النيل للتجارة',
  type: 'business',
  taxRegistrationNumber: '102010201',
  commercialRegisterNumber: '12345',
  address: egyptianAddress,
};

describe('buyer identity — what a document requires', () => {
  it('requires nothing of the buyer on a simplified invoice', () => {
    expect(requiresBuyerIdentity('simplified')).toBe(false);
    expect(buyerIdentityProblems(null, { market: 'EG', kind: 'simplified' })).toEqual([]);
    expect(buyerIdentityProblems(null, { market: 'SA', kind: 'simplified' })).toEqual([]);
  });

  it('accepts a complete Egyptian business on a standard invoice', () => {
    expect(buyerIdentityProblems(egyptianBusiness, { market: 'EG', kind: 'standard' })).toEqual([]);
  });

  it('refuses an Egyptian business with no tax registration number', () => {
    const problems = buyerIdentityProblems(
      { ...egyptianBusiness, taxRegistrationNumber: null },
      { market: 'EG', kind: 'standard' },
    );
    expect(problems.map((p) => p.field)).toContain('taxRegistrationNumber');
    expect(problems[0]?.message).toMatch(/tax registration number/i);
  });

  it('refuses a buyer with no registered name, even when the numbers are there', () => {
    const problems = buyerIdentityProblems(
      { ...egyptianBusiness, name: '   ' },
      { market: 'EG', kind: 'standard' },
    );
    expect(problems.map((p) => p.field)).toContain('name');
  });

  it('refuses an address that is missing a field the market marks mandatory', () => {
    const problems = buyerIdentityProblems(
      { ...egyptianBusiness, address: { ...egyptianAddress, governorate: null } },
      { market: 'EG', kind: 'standard' },
    );
    expect(problems.map((p) => p.field)).toContain('address');
    expect(problems.map((p) => p.message).join(' ')).toMatch(/governorate/);
  });

  it('identifies an Egyptian individual by national ID rather than a tax number', () => {
    const individual: BuyerIdentity = {
      name: 'أحمد محمود',
      type: 'individual',
      nationalId: '29001011234567',
      address: egyptianAddress,
    };
    expect(buyerIdentityProblems(individual, { market: 'EG', kind: 'standard' })).toEqual([]);
    const withoutId = buyerIdentityProblems(
      { ...individual, nationalId: null },
      { market: 'EG', kind: 'standard' },
    );
    expect(withoutId.map((p) => p.field)).toContain('nationalId');
  });

  it('takes a Saudi VAT number when the buyer has one', () => {
    const saudi: BuyerIdentity = {
      name: 'Riyadh Trading Est.',
      type: 'business',
      taxRegistrationNumber: '311111111100003',
      address: saudiAddress,
    };
    expect(buyerIdentityProblems(saudi, { market: 'SA', kind: 'standard' })).toEqual([]);
  });

  it('refuses a malformed Saudi VAT number instead of sending it to Fatoora', () => {
    const saudi: BuyerIdentity = {
      name: 'Riyadh Trading Est.',
      type: 'business',
      taxRegistrationNumber: '31111111110000',
      address: saudiAddress,
    };
    const problems = buyerIdentityProblems(saudi, { market: 'SA', kind: 'standard' });
    expect(problems.map((p) => p.field)).toContain('taxRegistrationNumber');
    expect(problems[0]?.message).toMatch(/15 digits/);
  });

  it('accepts a Saudi buyer who is not VAT registered but has a commercial register number', () => {
    const saudi: BuyerIdentity = {
      name: 'Al Noor Grocery',
      type: 'business',
      commercialRegisterNumber: '1010123456',
      address: saudiAddress,
    };
    expect(buyerIdentityProblems(saudi, { market: 'SA', kind: 'standard' })).toEqual([]);
  });

  it('refuses a Saudi buyer with neither a VAT number nor another registered ID', () => {
    const saudi: BuyerIdentity = {
      name: 'Al Noor Grocery',
      type: 'business',
      address: saudiAddress,
    };
    const problems = buyerIdentityProblems(saudi, { market: 'SA', kind: 'standard' });
    expect(problems.map((p) => p.field)).toContain('taxRegistrationNumber');
    expect(problems[0]?.message).toMatch(/commercial register number or national ID/);
  });

  it('refuses a document issued to the shop itself', () => {
    const problems = buyerIdentityProblems(
      { ...egyptianBusiness, taxRegistrationNumber: '102010201' },
      { market: 'EG', kind: 'standard', sellerTaxNumber: '102-010-201' },
    );
    expect(problems.map((p) => p.message).join(' ')).toMatch(/shop’s own/);
  });

  it('says whether the identity may be used, in one call', () => {
    expect(isBuyerIdentityComplete(egyptianBusiness, { market: 'EG', kind: 'standard' })).toBe(true);
    expect(isBuyerIdentityComplete(null, { market: 'EG', kind: 'standard' })).toBe(false);
    expect(isBuyerIdentityComplete(null, { market: 'EG', kind: 'simplified' })).toBe(true);
  });
});

describe('buyer identity — the stored shape', () => {
  it('drops blank fields so a half-typed record cannot look populated', () => {
    const stored = normaliseBuyerIdentity({
      name: '  شركة النيل  ',
      type: 'business',
      taxRegistrationNumber: '',
      commercialRegisterNumber: '  ',
      nationalId: null,
      address: { countryCode: 'eg', governorate: '', city: 'الدقي' },
    });
    expect(stored).toEqual({
      name: 'شركة النيل',
      type: 'business',
      taxRegistrationNumber: null,
      commercialRegisterNumber: null,
      nationalId: null,
      address: {
        countryCode: 'EG',
        governorate: null,
        city: 'الدقي',
        district: null,
        street: null,
        buildingNumber: null,
        postalCode: null,
        additionalNumber: null,
      },
    });
  });

  it('stores nothing when the shop typed nothing', () => {
    expect(normaliseBuyerIdentity({ name: '', taxRegistrationNumber: '  ' })).toBeNull();
    expect(normaliseBuyerIdentity(null)).toBeNull();
  });

  it('defaults the type to a business, which is what a standard invoice is for', () => {
    expect(normaliseBuyerIdentity({ name: 'شركة' })?.type).toBe('business');
  });

  it('checks a Saudi VAT number by the shape ZATCA publishes', () => {
    expect(isSaudiVatNumber('311111111100003')).toBe(true);
    expect(isSaudiVatNumber('3111 1111 1100 003')).toBe(true);
    expect(isSaudiVatNumber('411111111100003')).toBe(false);
    expect(saudiVatNumberProblem('31111111110000')).toMatch(/15 digits/);
    expect(saudiVatNumberProblem('311111111100003')).toBeNull();
  });
});
