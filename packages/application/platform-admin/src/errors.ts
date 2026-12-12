/** Errors the console maps onto API error codes without guessing from text. */
export class ClientNotFoundError extends Error {
  public readonly code = 'CLIENT_NOT_FOUND';
  public constructor(companyId: string) {
    super(`Client "${companyId}" not found`);
    this.name = 'ClientNotFoundError';
  }
}

export class InvalidPosLimitsError extends Error {
  public readonly code = 'INVALID_POS_LIMITS';
  public constructor(message: string) {
    super(message);
    this.name = 'InvalidPosLimitsError';
  }
}
