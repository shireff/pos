import type { PlatformAdminAction } from '@packages/domain-platform-admin';
import type { LicenseKey, Subscription, SubscriptionPlan } from '@packages/domain-billing';
import type { PosLimits } from '@packages/shared-kernel';

/**
 * One client, read from the client's own records.
 *
 * There is no master-side copy of a client and no synchronisation step: every
 * field here comes from the same rows the tenant's own app reads, so a change
 * the owner makes inside their client is visible to the console on the next
 * request without anything having to be replicated.
 */
export interface ClientRecord {
  companyId: string;
  name: string;
  businessType: string;
  createdAt: string;
  /** The tenant's own slug/link segment, when the tenant realm has issued one. */
  tenantSlug: string | null;
  /** Whether the company has at least one user holding its Owner role. */
  hasOwnerUser: boolean;
  subscription: Subscription | null;
  plan: SubscriptionPlan | null;
  licenseKey: LicenseKey | null;
  /**
   * The limit the client's licence carries, or null when it has no licence in
   * force. There is no separate store: the licence is the one place this lives.
   */
  posLimits: PosLimits | null;
  /** Registered, non-revoked POS terminals. */
  registeredPosTerminals: number;
}

export interface ClientRepository {
  list(): Promise<ClientRecord[]>;
  find(companyId: string): Promise<ClientRecord | null>;
  /**
   * Writes the limits onto the client's licence — the one store both the
   * console and the tenant's own enforcement read.
   */
  updatePosLimits(
    companyId: string,
    limits: PosLimits,
    adminId: string,
    reason: string,
  ): Promise<void>;
}

/** Where a platform admin mutation is recorded (Security.md §11.4). */
export type PlatformAdminActionSink = (action: PlatformAdminAction) => Promise<void>;
