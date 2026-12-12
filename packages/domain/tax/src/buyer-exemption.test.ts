/**
 * BR-KSA-49: the education and healthcare exemptions narrow the buyer's identity.
 *
 * An invoice issued under VATEX-SA-EDU or VATEX-SA-HEA has to identify the buyer
 * by national ID (scheme NAT) whether or not the buyer holds a VAT number. It is
 * the one place where holding a VAT number is not enough, so it is worth its own
 * test rather than a line inside the general buyer test.
 */
import { describe, expect, it } from 'vitest';
import { buyerIdentityProblems, type BuyerIdentity } from './buyer-identity';

const address = {
  countryCode: 'SA',
  city: 'Riyadh',
  district: 'Al Olaya',
  street: 'King Fahd Road',
  buildingNumber: '2322',
  postalCode: '12211',
};

function buyer(overrides: Partial<BuyerIdentity> = {}): BuyerIdentity {
  return {
    name: 'Riyadh Academy',
    type: 'business',
    taxRegistrationNumber: '310975123400003',
    address,
    ...overrides,
  };
}

const base = { market: 'SA' as const, kind: 'standard' as const, sellerTaxNumber: '399999999999993' };

describe('BR-KSA-49', () => {
  it('refuses a private education invoice whose buyer has only a VAT number', () => {
    const problems = buyerIdentityProblems(buyer(), { ...base, exemptionReason: 'VATEX-SA-EDU' });
    expect(problems.map((problem) => problem.field)).toContain('nationalId');
  });

  it('refuses a private healthcare invoice the same way', () => {
    const problems = buyerIdentityProblems(buyer(), { ...base, exemptionReason: 'VATEX-SA-HEA' });
    expect(problems.map((problem) => problem.message).join(' ')).toContain('VATEX-SA-HEA');
  });

  it('accepts the same invoice once the national ID is recorded', () => {
    const problems = buyerIdentityProblems(buyer({ nationalId: '1234567890' }), {
      ...base,
      exemptionReason: 'VATEX-SA-EDU',
    });
    expect(problems).toEqual([]);
  });

  it('leaves an ordinary invoice alone: no exemption, no national ID demanded', () => {
    expect(buyerIdentityProblems(buyer(), base)).toEqual([]);
  });

  it('does not apply the Saudi exemption rule to an Egyptian invoice', () => {
    const egyptian = buyer({ type: 'business', address: { ...address, countryCode: 'EG', governorate: 'Cairo' } });
    const problems = buyerIdentityProblems(egyptian, {
      market: 'EG',
      kind: 'standard',
      exemptionReason: 'VATEX-SA-EDU',
    });
    expect(problems.map((problem) => problem.field)).not.toContain('nationalId');
  });
});
