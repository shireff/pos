/** Machine-readable reasons a provisioning run can stop. */
export type ProvisioningErrorCode =
  | 'DATA_ROOT_INVALID'
  | 'PREFLIGHT_FAILED'
  | 'MONGOD_MISSING'
  | 'INSTANCE_UNREACHABLE'
  | 'MIGRATIONS_FAILED'
  | 'SCHEMA_MISMATCH'
  | 'SERVICE_INSTALL_FAILED'
  | 'LICENSE_INVALID'
  | 'LICENSE_KEY_INVALID';

/** A provisioning failure that carries a message written for the installer UI. */
export class ProvisioningError extends Error {
  public constructor(
    public readonly code: ProvisioningErrorCode,
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = 'ProvisioningError';
  }
}
