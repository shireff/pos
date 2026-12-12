import { z } from 'zod';
import { t } from '../../../../lib/i18n';

/**
 * The buyer's registered tax identity, as a standard tax invoice names them.
 *
 * Stored on the customer and copied onto a sale at issue time. The fields are
 * optional here because most customers have none; what a particular document
 * requires is decided by the market rule when the document is issued
 * (`@packages/domain-tax` buyer-identity), not at the counter where the record
 * is typed.
 */
export const BuyerAddressSchema = z.object({
  countryCode: z.string().min(2).max(2),
  governorate: z.string().optional().nullable(),
  city: z.string().optional().nullable(),
  district: z.string().optional().nullable(),
  street: z.string().optional().nullable(),
  buildingNumber: z.string().optional().nullable(),
  postalCode: z.string().optional().nullable(),
  additionalNumber: z.string().optional().nullable(),
});

export const BuyerIdentitySchema = z.object({
  name: z.string().optional(),
  type: z.enum(['business', 'individual', 'foreign']).optional(),
  taxRegistrationNumber: z.string().optional().nullable(),
  commercialRegisterNumber: z.string().optional().nullable(),
  nationalId: z.string().optional().nullable(),
  address: BuyerAddressSchema.optional().nullable(),
});

const creditTermsDays = z.number().int().nonnegative().optional();

export const CreateCustomerSchema = z.object({
  name: z.string().min(1, t('validation.nameRequired')),
  phone: z.string().min(1, t('validation.phoneRequired')),
  email: z.string().email(t('validation.email')).optional().nullable(),
  creditLimitPiasters: z.number().int().nonnegative(t('validation.creditLimitNonNegative')).optional(),
  creditTermsDays,
  notes: z.string().optional().nullable(),
  taxIdentity: BuyerIdentitySchema.optional().nullable(),
});

export const UpdateCustomerSchema = z.object({
  name: z.string().min(1, t('validation.nameRequired')).optional(),
  phone: z.string().min(1, t('validation.phoneRequired')).optional(),
  email: z.string().email(t('validation.email')).optional().nullable(),
  creditLimitPiasters: z.number().int().nonnegative(t('validation.creditLimitNonNegative')).optional(),
  notes: z.string().optional().nullable(),
  taxIdentity: BuyerIdentitySchema.optional().nullable(),
}).refine((data) => Object.keys(data).length > 0, {
  message: t('validation.atLeastOneField'),
});

export const MergeCustomersSchema = z.object({
  sourceId: z.string().uuid(t('validation.invalidUuid', { field: 'sourceId' })),
  targetId: z.string().uuid(t('validation.invalidUuid', { field: 'targetId' })),
}).refine((data) => data.sourceId !== data.targetId, {
  message: t('validation.sourceTargetDiffer'),
  path: ['targetId'],
});

export const RedeemLoyaltySchema = z.object({
  points: z.number().int().positive(t('validation.pointsPositive')),
  orderId: z.string().uuid(t('validation.invalidUuid', { field: 'orderId' })).optional().nullable(),
});

export const RecordCreditPaymentSchema = z.object({
  amountPiasters: z.number().int().positive(t('validation.amountPositive')),
  paymentMethod: z.string().min(1, t('validation.paymentMethodRequired')),
  referenceNumber: z.string().optional().nullable(),
  referenceType: z.string().optional().nullable(),
  referenceId: z.string().uuid(t('validation.invalidUuid', { field: 'referenceId' })).optional().nullable(),
});

export const SearchCustomersSchema = z.object({
  query: z.string().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  limit: z.number().int().positive().max(100).optional(),
  offset: z.number().int().nonnegative().optional(),
});
