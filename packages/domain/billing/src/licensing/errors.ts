/**
 * Licensing failures carry a stable machine code and an HTTP status so the API
 * layer can answer without translating domain concepts itself. The message key
 * is resolved by the caller's localizer (Arabic by default in this product).
 */
export type LicenseErrorCode =
  | 'LICENSE_NOT_FOUND'
  | 'LICENSE_ALREADY_ACTIVE'
  | 'LICENSE_REQUEST_ALREADY_PENDING'
  | 'LICENSE_ALREADY_REVOKED'
  | 'LICENSE_INVALID_TRANSITION'
  | 'LICENSE_INVALID_TERMS'
  | 'LICENSE_NOT_ACTIVE'
  | 'LICENSE_POS_LIMIT_EXCEEDED'
  | 'LICENSE_MULTIPLE_POS_NOT_ALLOWED'
  | 'LICENSE_OFFLINE_UNVERIFIED'
  | 'LICENSE_COMPANY_SETTINGS_MISSING';

export class LicenseError extends Error {
  public readonly name = 'LicenseError';

  public constructor(
    public readonly code: LicenseErrorCode,
    message: string,
    public readonly statusCode: number = 422,
    public readonly messageKey?: string,
    public readonly messageVars?: Record<string, string | number>,
  ) {
    super(message);
  }

  public static notFound(id: string): LicenseError {
    return new LicenseError(
      'LICENSE_NOT_FOUND',
      `License ${id} was not found.`,
      404,
      'license.error.notFound',
      { id },
    );
  }

  public static alreadyActive(companyId: string): LicenseError {
    return new LicenseError(
      'LICENSE_ALREADY_ACTIVE',
      `Company ${companyId} already has an active license.`,
      409,
      'license.error.alreadyActive',
      { companyId },
    );
  }

  public static alreadyRevoked(id: string): LicenseError {
    return new LicenseError(
      'LICENSE_ALREADY_REVOKED',
      `License ${id} is revoked and cannot change state.`,
      409,
      'license.error.alreadyRevoked',
      { id },
    );
  }

  public static invalidTransition(from: string, action: string): LicenseError {
    return new LicenseError(
      'LICENSE_INVALID_TRANSITION',
      `Cannot ${action} a license in status ${from}.`,
      409,
      'license.error.invalidTransition',
      { from, action },
    );
  }

  public static invalidTerms(reason: string): LicenseError {
    return new LicenseError(
      'LICENSE_INVALID_TERMS',
      reason,
      400,
      'license.error.invalidTerms',
      { reason },
    );
  }

  /** A pending, suspended, expired or revoked license does not permit selling. */
  public static notActive(status: string): LicenseError {
    return new LicenseError(
      'LICENSE_NOT_ACTIVE',
      `The license is ${status}; selling requires an active license.`,
      403,
      'license.error.notActive',
      { status },
    );
  }

  public static posLimitExceeded(limit: number): LicenseError {
    return new LicenseError(
      'LICENSE_POS_LIMIT_EXCEEDED',
      `This license allows ${limit} point(s) of sale.`,
      403,
      'license.error.posLimitExceeded',
      { limit },
    );
  }

  public static multiplePosNotAllowed(): LicenseError {
    return new LicenseError(
      'LICENSE_MULTIPLE_POS_NOT_ALLOWED',
      'This license does not allow more than one point of sale.',
      403,
      'license.error.multiplePosNotAllowed',
    );
  }
}
