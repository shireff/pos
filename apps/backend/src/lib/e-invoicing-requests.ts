/**
 * Reading the request bodies the e-invoicing routes accept.
 *
 * Kept together so the same field is required the same way everywhere, and so a
 * missing branch id is a 400 with a sentence rather than a 500 from a use case.
 */
import { ValidationError } from './errors';
import type { ZatcaParty } from '@packages/domain-e-invoicing';

export function requireBranchId(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError('branchId is required: the integration is configured per branch.');
  }
  return value;
}

export function requireBranch(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ValidationError('branchName is required.');
  return value;
}

/** The seller identity the platform records when it enables a branch. */
export function requireSeller(value: unknown): ZatcaParty {
  const seller = value as Partial<ZatcaParty> | undefined;
  if (!seller || typeof seller.name !== 'string' || typeof seller.vatNumber !== 'string') {
    throw new ValidationError('seller needs at least a name and a VAT number.');
  }
  return {
    name: seller.name,
    vatNumber: seller.vatNumber,
    nationalAddress: seller.nationalAddress,
    registrationNumber: seller.registrationNumber,
  };
}

/** The company data a tenant may edit. */
export function requireCompanyData(body: Record<string, unknown>): {
  vatNumber: string;
  companyName: string;
  branchName: string;
  nationalAddress: {
    buildingNumber: string;
    streetName: string;
    district: string;
    city: string;
    postalCode: string;
    additionalNumber?: string;
    countryCode: string;
  };
} {
  const address = body.nationalAddress as Record<string, string> | undefined;
  if (!address) throw new ValidationError('nationalAddress is required.');
  const text = (value: unknown, field: string): string => {
    if (typeof value !== 'string' || value.trim() === '') throw new ValidationError(`${field} is required.`);
    return value;
  };
  return {
    vatNumber: text(body.vatNumber, 'vatNumber'),
    companyName: text(body.companyName, 'companyName'),
    branchName: text(body.branchName, 'branchName'),
    nationalAddress: {
      buildingNumber: text(address.buildingNumber, 'nationalAddress.buildingNumber'),
      streetName: text(address.streetName, 'nationalAddress.streetName'),
      district: text(address.district, 'nationalAddress.district'),
      city: text(address.city, 'nationalAddress.city'),
      postalCode: text(address.postalCode, 'nationalAddress.postalCode'),
      additionalNumber: address.additionalNumber,
      countryCode: text(address.countryCode, 'nationalAddress.countryCode'),
    },
  };
}
