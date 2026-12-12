/** Errors the console maps onto API error codes without guessing from text. */
export class ClientNotFoundError extends Error {
  public readonly code = 'CLIENT_NOT_FOUND';
  public constructor(companyId: string) {
    super(`Client "${companyId}" not found`);
    this.name = 'ClientNotFoundError';
  }
}

/** The client has no licence in force, so there is no limit to change. */
export class ClientWithoutLicenseError extends Error {
  public readonly code = 'CLIENT_WITHOUT_LICENSE';
  public constructor(companyId: string) {
    super(`Client "${companyId}" has no licence in force, so it has no point-of-sale limit to set`);
    this.name = 'ClientWithoutLicenseError';
  }
}

export class InvalidPosLimitsError extends Error {
  public readonly code = 'INVALID_POS_LIMITS';
  public constructor(message: string) {
    super(message);
    this.name = 'InvalidPosLimitsError';
  }
}
