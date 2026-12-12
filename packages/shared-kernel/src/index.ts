export { Money } from './money';
export {
  MAX_QUANTITY,
  QUANTITY_DECIMALS,
  QUANTITY_SCALE,
  fromQuantityMilli,
  isPositiveQuantity,
  isQuantity,
  normaliseQuantity,
  piastersForQuantity,
  sumQuantities,
  sumQuantityMilli,
  toQuantityMilli,
} from './quantity';
export { PosLimits } from './pos-limits';
export type { PosLimitsProps } from './pos-limits';
export { DateTime } from './date-time';
export { Identifier } from './identifier';
export { Result } from './result';
export { DomainEventBase } from './domain-event-base';
export { EventBus, eventBus, ALL_EVENTS } from './event-bus';
export type { EventHandler } from './event-bus';
export { HybridLogicalClock } from './hlc';
export { logger } from './logger';
export type { LogLevel, LogContext } from './logger';
export {
  ALL_PERMISSION_CODES,
  SYSTEM_ROLE_PERMISSION_MATRIX,
  canAccessPermission,
  isPlatformPermission,
  PLATFORM_PERMISSION_CODES,
  TENANT_PERMISSION_CODES,
} from './permission-matrix';
export type { SystemRoleName } from './permission-matrix';
export {
  TENANT_ROLES,
  TENANT_ROLE_NAMES,
  roleRank,
  tenantRolePermissions,
  canAssignRole,
  assignableTenantPermissionCodes,
  permissionsExceedingRole,
} from './tenant-roles';
export type { TenantRoleKey } from './tenant-roles';
export {
  SubscriptionSyncStream,
  createSubscriptionStatusChangeEvent,
} from './subscription-sync-stream';
export type {
  SubscriptionStatusChangeEvent,
  SubscriptionSyncListener,
} from './subscription-sync-stream';
export { checkSelfLock, isActionBlocked, getLockMessage } from './commands/self-lock.command';
export type { CachedSubscriptionState, SelfLockResult } from './commands/self-lock.command';

// Licensing vocabulary shared by the API, the desktop/offline verifier and the UI
export {
  DEFAULT_TENANT_NAME,
  deriveLicenseStatus,
  resolveDisplayName,
} from './licensing';
export type {
  TenantLicenseStatus,
  StoredTenantLicenseStatus,
  TenantIdentityInput,
} from './licensing';

// Locale
export { getLocale, setLocale } from './locale';

// API error i18n
export { getApiErrorMessage } from './api-error-messages';
export type { SupportedLocale } from './api-error-messages';

// Validation schemas
export {
  LoginSchema,
  RefreshTokenSchema,
  LogoutSchema,
  RegisterDeviceSchema,
  RevokeDeviceSchema,
  UpgradeSubscriptionSchema,
  PlatformAdminLoginSchema,
  MfaVerifySchema,
  MfaSetupSchema,
  MfaSetupVerifySchema,
  ChangePlanSchema,
  SuspendSchema,
  ReactivateSchema,
  ExtendTrialSchema,
  CreateProductSchema,
  UpdateProductSchema,
  AddVariantSchema,
  ConfigureBundleSchema,
  GenerateBarcodeSchema,
  CreateCategorySchema,
  UpdateCategorySchema,
  MoveCategorySchema,
  CreateUnitSchema,
  UpdateUnitSchema,
  RequestLicenseSchema,
  IssueLicenseSchema,
  ApproveLicenseSchema,
  LicenseStateChangeSchema,
  UpdateLicenseTermsSchema,
  CreateTenantSchema,
  CreateTenantUserSchema,
  UpdateTenantUserSchema,
  ResetUserPasswordSchema,
  CreateCustomRoleSchema,
  UpdateCustomRoleSchema,
  UpdateReceiptSettingsSchema,
} from './schemas';
export type {
  LoginInput,
  RefreshTokenInput,
  LogoutInput,
  RegisterDeviceInput,
  RevokeDeviceInput,
  UpgradeSubscriptionInput,
  PlatformAdminLoginInput,
  MfaVerifyInput,
  MfaSetupInput,
  MfaSetupVerifyInput,
  ChangePlanInput,
  SuspendInput,
  ReactivateInput,
  ExtendTrialInput,
  CreateProductInput,
  UpdateProductInput,
  AddVariantInput,
  ConfigureBundleInput,
  GenerateBarcodeInput,
  CreateCategorySchemaInput,
  UpdateCategorySchemaInput,
  MoveCategorySchemaInput,
  CreateUnitSchemaInput,
  UpdateUnitSchemaInput,
  RequestLicenseInput,
  IssueLicenseInput,
  ApproveLicenseInput,
  LicenseStateChangeInput,
  UpdateLicenseTermsInput,
  CreateTenantInput,
  CreateTenantUserInput,
  UpdateTenantUserInput,
  ResetUserPasswordInput,
  CreateCustomRoleInput,
  UpdateCustomRoleInput,
  UpdateReceiptSettingsInput,
} from './schemas';

// The QR symbol encoder lives here because two lanes need it and neither owns
// it: printing draws it on paper, e-invoicing puts the ZATCA payload inside it.
export { encodeQr, matrixToRows, pickVersion, alignmentPatternPositions } from './qr/encode';
export type { QrEcc, QrMatrix, QrOptions } from './qr/encode';
