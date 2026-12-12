import {
  LicenseKey,
  Subscription,
  SubscriptionPlan,
  type License,
  type PlanFeatureFlags,
  type SubscriptionStatus,
} from '@packages/domain-billing';
import { PosLimits } from '@packages/shared-kernel';
import type { ClientRecord, ClientRepository } from '@packages/application-platform-admin';
import { getMongoDb } from './cloud-db';
import { getLicenseDeps } from './license-deps';
import { reconstitute as toLicense } from './license-repository';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** These collections key on string ids, not ObjectId. */
interface Doc {
  _id: string;
  [key: string]: any;
}

/**
 * Reads clients from the clients' own rows.
 *
 * Nothing here is a copy of tenant data and there is no sync step: the console
 * queries the same `companies`, `subscriptions`, `subscription_plans`,
 * `license_keys`, `devices`, `roles`, `user_branch_roles` and `users`
 * documents the tenant application writes. When an owner changes something
 * inside their client, the next console request sees it.
 *
 * This module belongs to the platform-admin surface. No tenant route may
 * import it.
 */

/** Field the tenant realm uses for a client's own slug. */
const TENANT_SLUG_FIELD = 'slug';

const DEFAULT_FEATURE_FLAGS: PlanFeatureFlags = {
  aiAssistant: false,
  ocr: false,
  fraudDetection: false,
  customRoles: false,
  branchLimit: null,
  userLimit: null,
};

function toIso(value: unknown, fallback: string | null = null): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return fallback;
}

function mapSubscription(doc: Doc | null): Subscription | null {
  if (!doc) return null;
  const status = (doc.status === 'trial' ? 'trialing' : doc.status) as SubscriptionStatus;
  return Subscription.reconstitute({
    id: String(doc._id),
    companyId: String(doc.company_id),
    planId: doc.plan_id ?? null,
    status,
    trialStartedAt: toIso(doc.trial_started_at),
    trialEndsAt: toIso(doc.trial_ends_at),
    currentPeriodStart: toIso(doc.activated_at),
    currentPeriodEnd: toIso(doc.period_ends_at),
    lockedAt: toIso(doc.locked_at),
    lockReason: doc.lock_reason ?? null,
    isFullAccessOverride: Boolean(doc.is_full_access_override),
    overrideExpiresAt: toIso(doc.override_expires_at),
    overrideReason: doc.override_reason ?? null,
    overrideGrantedByPlatformAdminId: doc.override_granted_by_platform_admin_id ?? null,
    createdAt: toIso(doc.created_at, new Date(0).toISOString()) as string,
    updatedAt: toIso(doc.updated_at, new Date(0).toISOString()) as string,
  });
}

function mapPlan(doc: Doc | null): SubscriptionPlan | null {
  if (!doc) return null;
  return SubscriptionPlan.reconstitute({
    id: String(doc._id ?? doc.code),
    code: doc.code,
    name: doc.name ?? doc.code,
    monthlyPriceEgp: Number(doc.monthlyPriceEgp ?? 0),
    featureFlags: { ...DEFAULT_FEATURE_FLAGS, ...(doc.featureFlags ?? {}) },
    isActive: doc.isActive !== false,
  });
}

function mapLicenseKey(doc: Doc | null): LicenseKey | null {
  if (!doc) return null;
  return LicenseKey.reconstitute({
    id: String(doc._id),
    companyId: String(doc.company_id),
    keyHash: String(doc.key_hash ?? ''),
    activatedAt: toIso(doc.activated_at, new Date(0).toISOString()) as string,
    lastValidatedAt: toIso(doc.last_validated_at, new Date(0).toISOString()) as string,
    gracePeriodEndsAt: toIso(doc.grace_period_ends_at),
  });
}

/**
 * The limit a licence carries.
 *
 * A pending licence counts: the operator sets the limit while deciding whether
 * to approve, and the number must be visible before approval. A revoked licence
 * grants nothing, so it reports no limit.
 */
function mapLicenceLimits(license: License | null): PosLimits | null {
  if (!license) return null;
  if (license.storedStatus === 'revoked') return null;
  try {
    return PosLimits.create({
      allowedPosTerminals: license.pointsOfSaleLimit,
      allowMultiplePos: license.allowMultiplePos,
    });
  } catch {
    return null;
  }
}

/**
 * Which licence governs a client's point-of-sale limit.
 *
 * The active licence first, because that is what enforcement reads; then a
 * pending one, because the operator sets the limit while deciding whether to
 * approve. A revoked licence grants nothing and is skipped.
 */
function pickGoverningLicense(licenses: License[]): License | null {
  const usable = licenses.filter((license) => license.storedStatus !== 'revoked');
  return (
    // `statusAt()` is the derived status, so an elapsed validity window counts
    // as expired rather than active.
    usable.find((license) => license.statusAt() === 'active') ??
    usable.find((license) => license.storedStatus === 'pending') ??
    null
  );
}

export class MongoClientRepository implements ClientRepository {
  public async list(): Promise<ClientRecord[]> {
    const db = await getMongoDb();
    const companies = await db
      .collection<Doc>('companies')
      .find({ is_deleted: { $ne: true } })
      .toArray();
    if (companies.length === 0) return [];

    const companyIds = companies.map((company) => String(company._id));
    const ownerPresence = await this.loadOwnerPresence(companyIds);

    const subscriptions = await db
      .collection<Doc>('subscriptions')
      .find({ company_id: { $in: companyIds } })
      .toArray();
    const licenseKeys = await db
      .collection<Doc>('license_keys')
      .find({ company_id: { $in: companyIds } })
      .toArray();
    const licenceDocs = await db
      .collection<Doc>('licenses')
      .find({ company_id: { $in: companyIds } })
      .toArray();
    const licencesByCompany = new Map<string, License[]>();
    for (const doc of licenceDocs) {
      const key = String(doc.company_id);
      const list = licencesByCompany.get(key) ?? [];
      list.push(toLicense(doc));
      licencesByCompany.set(key, list);
    }
    const deviceCounts = await db
      .collection<Doc>('devices')
      .aggregate([
        { $match: { company_id: { $in: companyIds }, is_revoked: { $ne: true } } },
        { $group: { _id: '$company_id', count: { $sum: 1 } } },
      ])
      .toArray();

    const subscriptionByCompany = new Map(
      subscriptions.map((doc) => [String(doc.company_id), doc]),
    );
    const licenseByCompany = new Map(licenseKeys.map((doc) => [String(doc.company_id), doc]));
    const devicesByCompany = new Map(
      deviceCounts.map((row) => [String(row._id), Number(row.count ?? 0)]),
    );

    const planCodes = [
      ...new Set(
        subscriptions.map((doc) => doc.plan_id).filter((code): code is string => Boolean(code)),
      ),
    ];
    const plans = planCodes.length
      ? await db.collection<Doc>('subscription_plans').find({ code: { $in: planCodes } }).toArray()
      : [];
    const planByCode = new Map(plans.map((doc) => [String(doc.code), doc]));

    return companies.map((company) => {
      const companyId = String(company._id);
      const subscription = mapSubscription(subscriptionByCompany.get(companyId) ?? null);
      return {
        companyId,
        name: String(company.name ?? companyId),
        businessType: String(company.business_type ?? 'retail'),
        createdAt: toIso(company.created_at, new Date(0).toISOString()) as string,
        tenantSlug:
          typeof company[TENANT_SLUG_FIELD] === 'string' ? company[TENANT_SLUG_FIELD] : null,
        hasOwnerUser: ownerPresence.get(companyId) ?? false,
        subscription,
        plan: subscription?.planId ? mapPlan(planByCode.get(subscription.planId) ?? null) : null,
        licenseKey: mapLicenseKey(licenseByCompany.get(companyId) ?? null),
        posLimits: mapLicenceLimits(
          pickGoverningLicense(licencesByCompany.get(companyId) ?? []),
        ),
        registeredPosTerminals: devicesByCompany.get(companyId) ?? 0,
      };
    });
  }

  public async find(companyId: string): Promise<ClientRecord | null> {
    const db = await getMongoDb();
    const company = await db.collection<Doc>('companies').findOne({ _id: companyId });
    if (!company) return null;

    const [subscriptionDoc, licenseDoc, licenceDocs, deviceCount, ownerPresence] = await Promise.all([
      db.collection<Doc>('subscriptions').findOne({ company_id: companyId }),
      db.collection<Doc>('license_keys').findOne({ company_id: companyId }),
      db.collection<Doc>('licenses').find({ company_id: companyId }).toArray(),
      db.collection<Doc>('devices').countDocuments({ company_id: companyId, is_revoked: { $ne: true } }),
      this.loadOwnerPresence([companyId]),
    ]);

    const subscription = mapSubscription(subscriptionDoc);
    const plan = subscription?.planId
      ? mapPlan(
          await db.collection<Doc>('subscription_plans').findOne({ code: subscription.planId }),
        )
      : null;

    return {
      companyId,
      name: String(company.name ?? companyId),
      businessType: String(company.business_type ?? 'retail'),
      createdAt: toIso(company.created_at, new Date(0).toISOString()) as string,
      tenantSlug:
        typeof company[TENANT_SLUG_FIELD] === 'string' ? company[TENANT_SLUG_FIELD] : null,
      hasOwnerUser: ownerPresence.get(companyId) ?? false,
      subscription,
      plan,
      licenseKey: mapLicenseKey(licenseDoc),
      posLimits: mapLicenceLimits(pickGoverningLicense(licenceDocs.map(toLicense))),
      registeredPosTerminals: deviceCount,
    };
  }

  /**
   * Changes the client's point-of-sale limit through the licence domain.
   *
   * The licence owns the rule (at least one terminal, no changes to a revoked
   * licence) and records `license_terms_updated` itself. Nothing is written to
   * the company record: there is one store for this fact.
   */
  public async updatePosLimits(
    companyId: string,
    limits: PosLimits,
    adminId: string,
    reason: string,
  ): Promise<void> {
    const deps = getLicenseDeps();
    const licenses = await deps.licenses.findByCompany(companyId);
    const license = pickGoverningLicense(licenses);
    if (!license) {
      throw new Error(`Client "${companyId}" has no licence in force`);
    }

    await deps.updateLicenseTerms.execute({
      licenseId: license.id,
      by: adminId,
      reason,
      patch: {
        pointsOfSaleLimit: limits.allowedPosTerminals,
        allowMultiplePos: limits.allowMultiplePos,
      },
    });
  }

  /**
   * Which companies have at least one user in their Owner role.
   *
   * Uses the same rows tenant RBAC uses (`roles` named Owner, then
   * `user_branch_roles`), so "has an owner" means the same thing here as it
   * does when the tenant app decides who may administer the company.
   */
  private async loadOwnerPresence(companyIds: string[]): Promise<Map<string, boolean>> {
    const presence = new Map<string, boolean>();
    if (companyIds.length === 0) return presence;

    const db = await getMongoDb();
    const ownerRoles = await db
      .collection<Doc>('roles')
      .find({
        company_id: { $in: companyIds },
        name: 'Owner',
        is_deleted: { $ne: true },
      })
      .toArray();

    const roleToCompany = new Map(ownerRoles.map((role) => [String(role._id), String(role.company_id)]));
    const roleIds = [...roleToCompany.keys()];
    if (roleIds.length === 0) return presence;

    const assignments = await db
      .collection<Doc>('user_branch_roles')
      .find({ role_id: { $in: roleIds } })
      .toArray();

    const userIds = [...new Set(assignments.map((row) => String(row.user_id)))];
    const users = await db
      .collection<Doc>('users')
      .find({ _id: { $in: userIds }, is_deleted: { $ne: true } })
      .toArray();
    const userIdToCompany = new Map(users.map((user) => [String(user._id), String(user.company_id)]));

    for (const assignment of assignments) {
      const companyId = userIdToCompany.get(String(assignment.user_id));
      if (companyId && roleToCompany.get(String(assignment.role_id)) === companyId) {
        presence.set(companyId, true);
      }
    }
    return presence;
  }
}
