import { NextRequest, NextResponse } from 'next/server';
import { t, translateBackupErrorCode, type Vars } from './i18n';

/**
 * Global Error Handler Utility
 *
 * Maps DomainError subclasses → standard API envelope (API.md §3).
 * All Route Handlers should call this in their catch blocks.
 *
 * Standard error envelope:
 * {
 *   success: false,
 *   error: {
 *     code: string,       // machine-readable error code (unchanged)
 *     message: string,    // human-readable, localized message
 *     requestId: string,  // propagated from X-Request-Id header
 *     details?: unknown,  // optional extra context (dev only)
 *   }
 * }
 *
 * Error codes are language-independent (NOT_FOUND, VALIDATION_ERROR,
 * UNAUTHORIZED, FORBIDDEN, ...) while messages are localized via the i18n
 * module (default locale: Arabic, driven by the Accept-Language header).
 */

export interface ApiError {
  code: string;
  message: string;
  statusCode: number;
}

export class DomainError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  /** Optional i18n key so handleApiError can re-localize per request locale. */
  public messageKey?: string;
  /** Optional i18n interpolation variables. */
  public messageVars?: Vars;

  public constructor(code: string, message: string, statusCode = 422) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class NotFoundError extends DomainError {
  public constructor(resource: string, id: string) {
    super('NOT_FOUND', t('errors.notFound', { resource, id }), 404);
    this.name = 'NotFoundError';
    this.messageKey = 'errors.notFound';
    this.messageVars = { resource, id };
  }
}

/**
 * A zod failure as a message a person can act on.
 *
 * zod's own message for a missing or wrong-typed field is "Invalid input", which
 * names nothing: a purchase order refused that way told the shop "Invalid input;
 * Invalid input" and left them guessing which of a dozen fields was wrong. The
 * field path is the part that makes it actionable, so it is always included.
 */
export function describeIssues(
  issues: ReadonlyArray<{ path?: ReadonlyArray<string | number | symbol>; message: string }>,
): string {
  return issues
    .map((issue) => {
      const path = (issue.path ?? []).map(String).join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

export class ValidationError extends DomainError {
  public constructor(message: string) {
    super('VALIDATION_ERROR', message, 400);
    this.name = 'ValidationError';
  }
}

export class UnauthorizedError extends DomainError {
  public constructor(message = t('auth.unauthorized')) {
    super('UNAUTHORIZED', message, 401);
    this.name = 'UnauthorizedError';
    this.messageKey = 'auth.unauthorized';
  }
}

/**
 * The session belongs to a device that has since been revoked.
 *
 * It carries its own code so a client can tell the person holding the terminal
 * what happened, instead of showing the generic "authentication required" that
 * says nothing about why the session ended (Security.md §6.1).
 */
export class DeviceRevokedError extends DomainError {
  public constructor() {
    super('DEVICE_REVOKED', t('auth.deviceRevoked'), 401);
    this.name = 'DeviceRevokedError';
    this.messageKey = 'auth.deviceRevoked';
  }
}

/**
 * Too many failed offline PIN attempts (Security.md §2.2, State_Machines.md §7).
 *
 * 423 rather than 401: the credential was not rejected this time, the account is
 * temporarily locked, and the client should tell the cashier to wait rather than
 * to try the PIN again.
 */
export class AccountLockedError extends DomainError {
  public constructor() {
    super('ACCOUNT_LOCKED', t('auth.pinLocked'), 423);
    this.name = 'AccountLockedError';
    this.messageKey = 'auth.pinLocked';
  }
}

/** The user has no offline PIN yet, so there is nothing to check. */
export class OfflinePinNotSetError extends DomainError {
  public constructor() {
    super('OFFLINE_PIN_NOT_SET', t('auth.pinNotSet'), 409);
    this.name = 'OfflinePinNotSetError';
    this.messageKey = 'auth.pinNotSet';
  }
}

/** The device must be registered online before a PIN can be used on it. */
export class DeviceNotRegisteredError extends DomainError {
  public constructor() {
    super('DEVICE_NOT_REGISTERED', t('auth.deviceNotRegistered'), 409);
    this.name = 'DeviceNotRegisteredError';
    this.messageKey = 'auth.deviceNotRegistered';
  }
}

export class ForbiddenError extends DomainError {
  public permissionCode?: string;

  public constructor(permissionCode?: string, message?: string) {
    const localized = message ?? t('errors.permissionDenied', { permission: permissionCode ?? '' });
    super('FORBIDDEN', localized, 403);
    this.name = 'ForbiddenError';
    this.permissionCode = permissionCode;
    if (!message) {
      this.messageKey = 'errors.permissionDenied';
      this.messageVars = { permission: permissionCode ?? '' };
    }
  }
}

/**
 * Realm-specific authentication failures for the Platform Admin surface
 * (Security.md §11.1, API.md §8).
 *
 * A tenant token presented on an admin route is not a generic 401. It is a
 * realm violation, and the console has to tell it apart from "no credential at
 * all" and "credential that is not a valid admin token" so it can send the
 * operator to the right sign-in instead of silently looping on a tenant
 * session. The status stays 401 (the caller is unauthenticated for this realm)
 * but the code is distinct, so nothing downstream has to guess from the
 * message text.
 */
export class PlatformAdminTokenMissingError extends DomainError {
  public constructor() {
    super('PLATFORM_ADMIN_TOKEN_MISSING', t('auth.missingToken'), 401);
    this.name = 'PlatformAdminTokenMissingError';
    this.messageKey = 'auth.missingToken';
  }
}

/** A token issued by the tenant realm was presented to a platform-admin route. */
export class TenantTokenOnPlatformRouteError extends DomainError {
  public constructor() {
    super('TENANT_TOKEN_ON_PLATFORM_ROUTE', t('auth.tenantTokenOnPlatformRoute'), 401);
    this.name = 'TenantTokenOnPlatformRouteError';
    this.messageKey = 'auth.tenantTokenOnPlatformRoute';
  }
}

/** A token that is not a valid, unexpired platform-admin token. */
export class PlatformAdminTokenInvalidError extends DomainError {
  public constructor() {
    super('PLATFORM_ADMIN_TOKEN_INVALID', t('auth.platformTokenRejected'), 401);
    this.name = 'PlatformAdminTokenInvalidError';
    this.messageKey = 'auth.platformTokenRejected';
  }
}

/**
 * The link the request arrived on names a different tenant than the token does.
 *
 * This is the isolation refusal: a token minted on tenant A's link is not valid on
 * tenant B's link, even when the credentials behind it are identical.
 */
export class TenantMismatchError extends DomainError {
  public constructor(linkTenant: string, tokenTenant: string) {
    super('TENANT_MISMATCH', t('auth.tenantMismatch'), 403);
    this.name = 'TenantMismatchError';
    this.messageKey = 'auth.tenantMismatch';
    this.linkTenant = linkTenant;
    this.tokenTenant = tokenTenant;
  }

  /** Recorded for the server log only; never returned to the caller. */
  public readonly linkTenant: string;
  public readonly tokenTenant: string;
}

/**
 * A request body names a company other than the session's.
 *
 * The company a write belongs to comes from the verified token and from nowhere
 * else. A body field that disagrees is either a client bug or an attempt to write
 * into another tenant, and both are refused loudly rather than ignored: silently
 * overriding the field would leave the caller believing it worked.
 */
export class BodyTenantMismatchError extends DomainError {
  public constructor() {
    super(
      'TENANT_MISMATCH_IN_BODY',
      'The body names a different company than the session. The company is taken from the session only.',
      403,
    );
    this.name = 'BodyTenantMismatchError';
  }
}

/** The request arrived on an address that identifies no tenant, where one is required. */
export class TenantUnresolvedError extends DomainError {
  public constructor() {
    super('TENANT_UNRESOLVED', t('auth.tenantUnresolved'), 400);
    this.name = 'TenantUnresolvedError';
    this.messageKey = 'auth.tenantUnresolved';
  }
}

/** The link names a tenant that does not exist, or that is archived. */
export class UnknownTenantError extends DomainError {
  public constructor() {
    super('TENANT_NOT_FOUND', t('auth.tenantInvalid'), 404);
    this.name = 'UnknownTenantError';
    this.messageKey = 'auth.tenantInvalid';
  }
}

/** A tenant slug is already in use. Slugs are unique across the platform. */
export class TenantSlugTakenError extends DomainError {
  public constructor(slug: string) {
    super('TENANT_SLUG_TAKEN', t('errors.tenantSlugTaken', { slug }), 409);
    this.name = 'TenantSlugTakenError';
    this.messageKey = 'errors.tenantSlugTaken';
    this.messageVars = { slug };
  }
}

/** A candidate tenant slug does not satisfy the format rules. */
export class InvalidTenantSlugError extends DomainError {
  public constructor(slug: string, reason: string) {
    super('INVALID_TENANT_SLUG', t('errors.tenantSlugInvalid', { slug, reason }), 400);
    this.name = 'InvalidTenantSlugError';
    this.messageKey = 'errors.tenantSlugInvalid';
    this.messageVars = { slug, reason };
  }
}

/**
 * Settings errors.
 *
 * A tenant writing a value for a feature the platform has not allowed is
 * refused, never stored and ignored: a control that appears to work and does
 * nothing is worse than a control that explains itself.
 */
export class UnknownSettingError extends DomainError {
  public constructor(key: string) {
    super('UNKNOWN_SETTING', `No setting named "${key}" exists`, 400);
    this.name = 'UnknownSettingError';
  }
}

export class InvalidSettingValueError extends DomainError {
  public constructor(message: string) {
    super('INVALID_SETTING_VALUE', message, 400);
    this.name = 'InvalidSettingValueError';
  }
}

/** The platform has not allowed this feature for this client. */
export class SettingNotGrantedError extends DomainError {
  public constructor(key: string) {
    super(
      'SETTING_NOT_GRANTED_BY_PLATFORM',
      `"${key}" has not been enabled for this account by the platform`,
      403,
    );
    this.name = 'SettingNotGrantedError';
  }
}

/** An action is refused because the setting that governs it is off. */
export class SettingDisabledError extends DomainError {
  public constructor(key: string) {
    super('SETTING_DISABLED', `This action requires "${key}" to be enabled`, 403);
    this.name = 'SettingDisabledError';
  }
}

/**
 * Maps an unknown error to a standard API error response.
 */
export function handleApiError(error: unknown, request: NextRequest): NextResponse {
  const requestId = request.headers.get('x-request-id') ?? crypto.randomUUID();
  const isDev = process.env.NODE_ENV === 'development';

  if (error instanceof DomainError) {
    // Re-localize using the request's Accept-Language (default: Arabic),
    // keeping the original message as fallback when no key is available.
    const message = error.messageKey
      ? t(error.messageKey, error.messageVars, request)
      : error.message;

    return NextResponse.json(
      {
        success: false,
        error: {
          code: error.code,
          message,
          requestId,
          ...(error instanceof ForbiddenError && error.permissionCode
            ? { permissionCode: error.permissionCode }
            : {}),
          ...(isDev ? { stack: error.stack } : {}),
        },
      },
      { status: error.statusCode, headers: { 'X-Request-Id': requestId } },
    );
  }

  // Structured backup errors from @packages/application-backup (carry code
  // + statusCode, localized via translateBackupErrorCode).
  if (
    error &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { statusCode?: unknown }).statusCode === 'number'
  ) {
    const code = (error as { code: string }).code;
    const statusCode = (error as { statusCode: number }).statusCode;
    // Structured errors from a package (backup, licensing) carry their own code
    // and status. When they also name an i18n key, that key is the message; the
    // backup catalogue is the fallback for the codes that have one.
    const messageKey = (error as { messageKey?: unknown }).messageKey;
    const messageVars = (error as { messageVars?: Vars }).messageVars;
    const message =
      typeof messageKey === 'string' ? t(messageKey, messageVars, request) : translateBackupErrorCode(code, request);

    return NextResponse.json(
      {
        success: false,
        error: {
          code,
          message,
          requestId,
          ...(isDev ? { stack: error instanceof Error ? error.stack : undefined } : {}),
        },
      },
      { status: statusCode, headers: { 'X-Request-Id': requestId } },
    );
  }

  // Unknown / unexpected errors — never expose internals in production
  const genericMessage =
    isDev && error instanceof Error
      ? error.message
      : t('errors.unexpected', undefined, request);

  return NextResponse.json(
    {
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: genericMessage,
        requestId,
      },
    },
    { status: 500, headers: { 'X-Request-Id': requestId } },
  );
}
