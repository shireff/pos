export type PlatformAdminRole = 'super_admin' | 'support';

/** The code recorded when the master adds a client (Tenant_Isolation.md §4.1). */
export const ACCOUNT_CREATED_ACTION: PlatformAdminActionCode = 'account_created';

/**
 * A master action on a client's backup. Declared here rather than written as a
 * string in the route, so the platform-admin trail has one vocabulary and the
 * tenant audit catalogue does not have to list codes it never writes.
 */
export const CLIENT_BACKUP_TRIGGERED_ACTION: PlatformAdminActionCode = 'client_backup_triggered';
export const CLIENT_BACKUP_RESTORED_ACTION: PlatformAdminActionCode = 'client_backup_restored';
export const CLIENT_TENDER_TYPES_CHANGED_ACTION: PlatformAdminActionCode = 'tender_types_changed';
export const CLIENT_DATA_RESET_ACTION: PlatformAdminActionCode = 'client_data_reset';

export type PlatformAdminActionCode =
  | 'plan_changed'
  | 'override_granted'
  | 'override_revoked'
  | 'account_created'
  | 'account_locked'
  | 'account_unlocked'
  | 'trial_extended'
  | 'pos_limits_changed'
  | 'setting_changed'
  | 'user_created'
  | 'user_role_changed'
  | 'tender_types_changed'
  | 'client_data_reset'
  | 'admin_login'
  | 'admin_logout'
  | 'admin_login_failed'
  | 'license_requested'
  | 'license_issued'
  | 'license_approved'
  | 'license_suspended'
  | 'license_revoked'
  | 'license_terms_updated'
  | 'client_backup_triggered'
  | 'client_backup_restored';

export interface TenantOverrideProps {
  platformAdminId: string;
  reason: string;
  grantedAt: string;
  expiresAt: string | null;
}

export class TenantOverride {
  public readonly platformAdminId: string;
  public readonly reason: string;
  public readonly grantedAt: string;
  public readonly expiresAt: string | null;

  private constructor(props: TenantOverrideProps) {
    if (!props.reason || props.reason.trim().length === 0) {
      throw new Error('TenantOverride: reason is mandatory');
    }
    this.platformAdminId = props.platformAdminId;
    this.reason = props.reason;
    this.grantedAt = props.grantedAt;
    this.expiresAt = props.expiresAt;
  }

  public static create(props: Omit<TenantOverrideProps, 'grantedAt'>): TenantOverride {
    return new TenantOverride({
      ...props,
      grantedAt: new Date().toISOString(),
    });
  }

  public isActive(asOf: Date = new Date()): boolean {
    return this.expiresAt === null || new Date(this.expiresAt) > asOf;
  }
}
