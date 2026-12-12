import { z } from 'zod';

const UUIDv7Schema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    'Invalid UUIDv7 format',
  );
const LocalizedNameSchema = z.object({
  ar: z.string().min(1, 'Arabic name is required'),
  en: z.string().optional(),
});

// ─── Auth Schemas ────────────────────────────────────────────────────────────

export const LoginSchema = z.object({
  companyCode: z.string().min(1, 'Company code is required'),
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  deviceFingerprint: z.string().min(1, 'Device fingerprint is required'),
  deviceType: z.enum(['desktop', 'android']),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const RefreshTokenSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
});
export type RefreshTokenInput = z.infer<typeof RefreshTokenSchema>;

export const LogoutSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
});
export type LogoutInput = z.infer<typeof LogoutSchema>;

// ─── Device Schemas ──────────────────────────────────────────────────────────

export const RegisterDeviceSchema = z.object({
  deviceFingerprint: z.string().min(1, 'Device fingerprint is required'),
  deviceType: z.enum(['desktop', 'android']),
});
export type RegisterDeviceInput = z.infer<typeof RegisterDeviceSchema>;

export const RevokeDeviceSchema = z.object({
  deviceId: z.string().min(1, 'Device ID is required'),
});
export type RevokeDeviceInput = z.infer<typeof RevokeDeviceSchema>;

// ─── Subscription Schemas ────────────────────────────────────────────────────

export const UpgradeSubscriptionSchema = z.object({
  planId: z.enum(['basic', 'pro', 'enterprise']),
  billingCycle: z.enum(['monthly', 'annual']),
});
export type UpgradeSubscriptionInput = z.infer<typeof UpgradeSubscriptionSchema>;

// ─── Platform Admin Auth Schemas ─────────────────────────────────────────────

export const PlatformAdminLoginSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});
export type PlatformAdminLoginInput = z.infer<typeof PlatformAdminLoginSchema>;

export const MfaVerifySchema = z.object({
  mfaChallengeToken: z.string().min(1, 'MFA challenge token is required'),
  code: z.string().regex(/^\d{6}$/, 'MFA code must be 6 digits'),
});
export type MfaVerifyInput = z.infer<typeof MfaVerifySchema>;

export const MfaSetupSchema = z.object({
  email: z.string().email('Email must be valid'),
  password: z.string().min(1, 'Password is required'),
});
export type MfaSetupInput = z.infer<typeof MfaSetupSchema>;

export const MfaSetupVerifySchema = z.object({
  setupToken: z.string().min(1, 'MFA setup token is required'),
  code: z.string().regex(/^\d{6}$/, 'MFA code must be 6 digits'),
});
export type MfaSetupVerifyInput = z.infer<typeof MfaSetupVerifySchema>;

// ─── Platform Admin Tenant Management Schemas ────────────────────────────────

export const ChangePlanSchema = z.object({
  planId: z.enum(['basic', 'pro', 'enterprise']),
  reason: z.string().min(1, 'Reason is mandatory'),
});
export type ChangePlanInput = z.infer<typeof ChangePlanSchema>;

export const SuspendSchema = z.object({
  reason: z.string().min(1, 'Reason is mandatory'),
});
export type SuspendInput = z.infer<typeof SuspendSchema>;

export const ReactivateSchema = z.object({
  reason: z.string().min(1, 'Reason is mandatory'),
});
export type ReactivateInput = z.infer<typeof ReactivateSchema>;

export const ExtendTrialSchema = z.object({
  newTrialEndsAt: z.string().datetime('newTrialEndsAt must be a valid ISO date'),
  reason: z.string().min(1, 'Reason is mandatory'),
});
export type ExtendTrialInput = z.infer<typeof ExtendTrialSchema>;

// ─── Tenant Provisioning & Tenant Administration Schemas ─────────────────────

/**
 * Creating a client. The slug is the client's link and is required: the master
 * chooses it, and the platform refuses a duplicate rather than inventing one.
 */
export const CreateTenantSchema = z.object({
  name: z.string().min(1, 'A client name is required'),
  slug: z.string().min(3, 'A link of at least 3 characters is required').max(32),
  businessType: z
    .enum([
      'grocery',
      'pharmacy',
      'mobile',
      'electronics',
      'clothing',
      'cosmetics',
      'gifts',
      'stationery',
      'hardware',
      'bakery',
      'bookstore',
      'restaurant',
      'wholesale',
      'butcher',
      'fuel',
      'laundry',
      'workshop',
    ]),
  defaultCurrency: z.string().length(3).optional(),
  defaultLanguage: z.enum(['ar', 'en']).optional(),
  timezone: z.string().min(1).optional(),
  owner: z.object({
    name: z.string().min(1, 'An owner name is required'),
    email: z.string().email('A valid owner email is required'),
    phone: z.string().optional(),
    password: z.string().min(8, 'The owner password must be at least 8 characters'),
  }),
  branchName: z.string().min(1).optional(),
});
export type CreateTenantInput = z.infer<typeof CreateTenantSchema>;

/** An Owner creating a user inside their own tenant. */
export const CreateTenantUserSchema = z.object({
  name: z.string().min(1, 'A name is required'),
  email: z.string().email('A valid email is required'),
  phone: z.string().optional(),
  password: z.string().min(8, 'The password must be at least 8 characters'),
  roleId: z.string().min(1, 'A role is required'),
});
export type CreateTenantUserInput = z.infer<typeof CreateTenantUserSchema>;

export const UpdateTenantUserSchema = z
  .object({
    name: z.string().min(1).optional(),
    phone: z.string().optional(),
    email: z.string().email().optional(),
    roleId: z.string().min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    { message: 'At least one field is required' },
  );
export type UpdateTenantUserInput = z.infer<typeof UpdateTenantUserSchema>;

export const ResetUserPasswordSchema = z.object({
  password: z.string().min(8, 'The password must be at least 8 characters'),
});
export type ResetUserPasswordInput = z.infer<typeof ResetUserPasswordSchema>;

/** An Owner composing a role under a system-role ceiling. */
export const CreateCustomRoleSchema = z.object({
  name: z.string().min(1, 'A role name is required'),
  ceilingRoleId: z.string().min(1, 'A ceiling role is required'),
  permissions: z.array(z.string().min(1)).default([]),
});
export type CreateCustomRoleInput = z.infer<typeof CreateCustomRoleSchema>;

export const UpdateCustomRoleSchema = z
  .object({
    name: z.string().min(1).optional(),
    permissions: z.array(z.string().min(1)).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: 'At least one field is required' });
export type UpdateCustomRoleInput = z.infer<typeof UpdateCustomRoleSchema>;

/** The tenant's receipt font and size. */
export const UpdateReceiptSettingsSchema = z.object({
  fontFamily: z.enum(['A', 'B']),
  fontSize: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});
export type UpdateReceiptSettingsInput = z.infer<typeof UpdateReceiptSettingsSchema>;

// ─── Catalog Schemas ───────────────────────────────────────────────────────

export const CreateProductSchema = z.object({
  name: LocalizedNameSchema,
  sku: z.string().min(1, 'SKU is required'),
  categoryId: UUIDv7Schema.optional(),
  unitId: UUIDv7Schema.optional(),
  costPrice: z.number().int().positive('Cost price must be a positive integer'),
  sellingPrice: z.number().int().positive('Selling price must be a positive integer'),
  status: z.enum(['active', 'archived']).optional().default('active'),
});
export type CreateProductInput = z.infer<typeof CreateProductSchema>;

export const UpdateProductSchema = z
  .object({
    name: LocalizedNameSchema.optional(),
    sku: z.string().min(1, 'SKU is required').optional(),
    categoryId: UUIDv7Schema.optional(),
    unitId: UUIDv7Schema.optional(),
    costPrice: z.number().int().positive('Cost price must be a positive integer').optional(),
    sellingPrice: z.number().int().positive('Selling price must be a positive integer').optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });
export type UpdateProductInput = z.infer<typeof UpdateProductSchema>;

export const AddVariantSchema = z.object({
  name: LocalizedNameSchema,
  sku: z.string().min(1, 'SKU is required'),
  barcode: z.string().min(1, 'Barcode is required').optional(),
  additionalPrice: z.number().int().nonnegative('Additional price must be non-negative'),
  attributes: z.record(z.string(), z.string()),
});
export type AddVariantInput = z.infer<typeof AddVariantSchema>;

export const ConfigureBundleSchema = z.object({
  components: z
    .array(
      z.object({
        componentProductId: UUIDv7Schema,
        quantity: z.number().int().positive('Quantity must be a positive integer'),
        deductionRatio: z.number().min(0).max(1, 'Deduction ratio must be between 0 and 1'),
      }),
    )
    .min(1, 'At least one bundle component is required'),
});
export type ConfigureBundleInput = z.infer<typeof ConfigureBundleSchema>;

export const GenerateBarcodeSchema = z.object({
  variantId: UUIDv7Schema.optional(),
  barcodeType: z.enum(['EAN-13', 'Code128']).optional(),
});
export type GenerateBarcodeInput = z.infer<typeof GenerateBarcodeSchema>;

// ─── Category Schemas ─────────────────────────────────────────────────────────

export const CreateCategorySchema = z.object({
  companyId: z.string().min(1, 'Company ID is required'),
  name: LocalizedNameSchema,
  parentId: UUIDv7Schema.optional().nullable(),
  sortOrder: z.number().int().nonnegative().optional(),
});
export type CreateCategorySchemaInput = z.infer<typeof CreateCategorySchema>;

export const UpdateCategorySchema = z
  .object({
    companyId: z.string().min(1, 'Company ID is required').optional(),
    name: LocalizedNameSchema.optional(),
    sortOrder: z.number().int().nonnegative().optional(),
    // parentId intentionally excluded — use move endpoint for tree restructuring
  })
  .refine((data) => data.name !== undefined || data.sortOrder !== undefined, {
    message: 'At least one of name or sortOrder is required',
  });
export type UpdateCategorySchemaInput = z.infer<typeof UpdateCategorySchema>;

export const MoveCategorySchema = z.object({
  companyId: z.string().min(1, 'Company ID is required').optional(),
  newParentId: UUIDv7Schema.nullable(),
  sortOrder: z.number().int().nonnegative().optional(),
});
export type MoveCategorySchemaInput = z.infer<typeof MoveCategorySchema>;

// ─── Unit Schemas ─────────────────────────────────────────────────────────────

export const CreateUnitSchema = z.object({
  companyId: z.string().min(1, 'Company ID is required'),
  name: LocalizedNameSchema,
  abbreviation: z.string().min(1, 'Abbreviation is required').max(10, 'Abbreviation too long'),
  isBaseUnit: z.boolean(),
  conversionFactorToBase: z.number().positive('conversionFactorToBase must be positive'),
});
export type CreateUnitSchemaInput = z.infer<typeof CreateUnitSchema>;

export const UpdateUnitSchema = z
  .object({
    companyId: z.string().min(1, 'Company ID is required').optional(),
    name: LocalizedNameSchema.optional(),
    abbreviation: z.string().min(1).max(10).optional(),
    conversionFactorToBase: z.number().positive().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.abbreviation !== undefined ||
      data.conversionFactorToBase !== undefined,
    { message: 'At least one field is required' },
  );
export type UpdateUnitSchemaInput = z.infer<typeof UpdateUnitSchema>;

// ─── Licensing Schemas ──────────────────────────────────────────────────────

const IsoDateSchema = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Must be an ISO 8601 date');

/**
 * A tenant's request. There is deliberately nowhere to put a status, a license
 * number, a POS limit or an approval: those are the platform's to set.
 */
export const RequestLicenseSchema = z.object({
  notes: z.string().max(2000).optional(),
});
export type RequestLicenseInput = z.infer<typeof RequestLicenseSchema>;

export const IssueLicenseSchema = z.object({
  companyId: z.string().min(1, 'companyId is required'),
  licenseName: z.string().min(1, 'licenseName is required').max(120),
  validFrom: IsoDateSchema.optional(),
  validTo: IsoDateSchema.optional(),
  pointsOfSaleLimit: z.number().int().min(1, 'pointsOfSaleLimit must be at least 1').max(1000).optional(),
  allowMultiplePos: z.boolean().optional(),
  notes: z.string().max(2000).nullable().optional(),
  licenseNumber: z
    .string()
    .regex(/^LIC-\d{4}-[A-Z0-9]{8}$/, 'licenseNumber must look like LIC-2026-7F3K9Q2M')
    .optional(),
});
export type IssueLicenseInput = z.infer<typeof IssueLicenseSchema>;

export const ApproveLicenseSchema = z.object({
  licenseName: z.string().min(1, 'licenseName cannot be empty').max(120).optional(),
  validFrom: IsoDateSchema.optional(),
  validTo: IsoDateSchema.optional(),
  pointsOfSaleLimit: z.number().int().min(1).max(1000).optional(),
  allowMultiplePos: z.boolean().optional(),
  notes: z.string().max(2000).nullable().optional(),
  reason: z.string().min(1).max(500).optional(),
});
export type ApproveLicenseInput = z.infer<typeof ApproveLicenseSchema>;

export const LicenseStateChangeSchema = z.object({
  reason: z.string().min(1, 'reason is mandatory'),
});
export type LicenseStateChangeInput = z.infer<typeof LicenseStateChangeSchema>;

export const UpdateLicenseTermsSchema = z
  .object({
    pointsOfSaleLimit: z.number().int().min(1).max(1000).optional(),
    allowMultiplePos: z.boolean().optional(),
    validFrom: IsoDateSchema.optional(),
    validTo: IsoDateSchema.optional(),
    notes: z.string().max(2000).nullable().optional(),
    reason: z.string().min(1).max(500).optional(),
  })
  .refine(
    (data) =>
      data.pointsOfSaleLimit !== undefined ||
      data.allowMultiplePos !== undefined ||
      data.validFrom !== undefined ||
      data.validTo !== undefined ||
      data.notes !== undefined,
    { message: 'At least one term must be provided' },
  );
export type UpdateLicenseTermsInput = z.infer<typeof UpdateLicenseTermsSchema>;
