import { PosLimits } from '@packages/shared-kernel';
import { EntitlementResolver } from '@packages/domain-billing';
import type { ClientRecord } from './ports';

/** What the console shows for one client. Built on read, never stored. */
export interface ClientView {
  companyId: string;
  name: string;
  businessType: string;
  createdAt: string;
  tenant: {
    slug: string | null;
    hasOwnerUser: boolean;
    /**
     * A client is only fully created when it has both its tenant slug and its
     * first owner user. A row without them is a failed creation and is shown
     * as such, not as a client that happens to be missing a detail.
     */
    provisioningComplete: boolean;
  };
  subscription: {
    status: string;
    planId: string | null;
    planName: string | null;
    trialEndsAt: string | null;
    trialDaysRemaining: number | null;
    trialExpired: boolean;
    /** Entitlement resolved by the existing billing rules (Database.md §2.16.1). */
    entitlement: 'full' | 'plan' | 'locked';
    writeLocked: boolean;
  };
  licenseKey: {
    present: boolean;
    lastValidatedAt: string | null;
    gracePeriodEndsAt: string | null;
    withinGracePeriod: boolean;
  };
  posTerminals: {
    registered: number;
    allowedPosTerminals: number;
    allowMultiplePos: boolean;
    /** The number actually permitted once `allowMultiplePos` is applied. */
    effectivePosTerminals: number;
    /** True once a licence carries a limit; false when the client has none. */
    isConfigured: boolean;
    /** Which store answered: always the licence, never a copy. */
    source: 'license';
    remaining: number;
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function toClientView(record: ClientRecord, asOf: Date = new Date()): ClientView {
  const { subscription, plan } = record;
  const limits = record.posLimits ?? PosLimits.single();

  const entitlement = subscription
    ? EntitlementResolver.resolve(subscription, plan, asOf)
    : ('locked' as const);

  const trialEndsAt = subscription?.trialEndsAt ?? null;
  const trialExpired =
    trialEndsAt !== null && new Date(trialEndsAt).getTime() <= asOf.getTime();
  const trialDaysRemaining = trialEndsAt
    ? Math.ceil((new Date(trialEndsAt).getTime() - asOf.getTime()) / DAY_MS)
    : null;

  const effective = limits.effectivePosTerminals;

  return {
    companyId: record.companyId,
    name: record.name,
    businessType: record.businessType,
    createdAt: record.createdAt,
    tenant: {
      slug: record.tenantSlug,
      hasOwnerUser: record.hasOwnerUser,
      provisioningComplete: record.tenantSlug !== null && record.hasOwnerUser,
    },
    subscription: {
      status: subscription?.status ?? 'unknown',
      planId: subscription?.planId ?? null,
      planName: plan?.name ?? null,
      trialEndsAt,
      trialDaysRemaining,
      trialExpired,
      entitlement,
      writeLocked: subscription ? subscription.isWriteLocked(asOf) : true,
    },
    licenseKey: {
      present: record.licenseKey !== null,
      lastValidatedAt: record.licenseKey?.lastValidatedAt ?? null,
      gracePeriodEndsAt: record.licenseKey?.gracePeriodEndsAt ?? null,
      withinGracePeriod: record.licenseKey?.isWithinGracePeriod(asOf) ?? false,
    },
    posTerminals: {
      registered: record.registeredPosTerminals,
      allowedPosTerminals: limits.allowedPosTerminals,
      allowMultiplePos: limits.allowMultiplePos,
      effectivePosTerminals: effective,
      isConfigured: record.posLimits !== null,
      source: 'license',
      remaining: Math.max(0, effective - record.registeredPosTerminals),
    },
  };
}
