import { DEFAULT_TENANT_NAME as SHARED_DEFAULT_TENANT_NAME, resolveDisplayName } from '@packages/shared-kernel';
import type { License } from './license.entity';
import type { LicenseStatus } from './license-status';

/**
 * The two enforcement points the license actually governs, plus the one place
 * the tenant's display name is decided.
 *
 * Everything here is a pure decision over a license and a moment in time, so the
 * API, the desktop, the Android app and the offline verifier all reach the same
 * verdict from the same code.
 */
export type LicenseDenialCode =
  | 'LICENSE_NOT_ACTIVE'
  | 'LICENSE_POS_LIMIT_EXCEEDED'
  | 'LICENSE_MULTIPLE_POS_NOT_ALLOWED';

export interface SellAccessDecision {
  allowed: boolean;
  /** `none` means the company has no license at all. */
  status: LicenseStatus | 'trialing' | 'none';
  code: LicenseDenialCode | null;
}

/** A pending, suspended, expired or revoked license must not permit selling. */
export function evaluateSellAccess(
  license: License | null,
  asOf: Date = new Date(),
): SellAccessDecision {
  if (!license) return { allowed: false, status: 'none', code: 'LICENSE_NOT_ACTIVE' };

  const status = license.statusAt(asOf);
  if (status !== 'active') return { allowed: false, status, code: 'LICENSE_NOT_ACTIVE' };
  return { allowed: true, status, code: null };
}

export interface PosRegistrationContext {
  license: License | null;
  /** POS terminals already registered and not revoked, excluding this one. */
  activePosTerminals: number;
  /** True when this fingerprint is already a registered terminal. */
  isExistingTerminal: boolean;
  asOf?: Date;
}

export interface PosRegistrationDecision {
  allowed: boolean;
  status: LicenseStatus | 'none';
  code: LicenseDenialCode | null;
}

/**
 * Checked where a POS terminal registers.
 *
 * Registration is not gated on the license being active. A shop that cannot
 * register a terminal cannot get far enough to ask for a license either, and
 * registering one sells nothing: selling is what the license gates, and
 * `evaluateSellAccess` stays strict about it.
 *
 * What registration does enforce is the limit, whenever a license exists to carry
 * one: over `pointsOfSaleLimit`, or a second terminal on a license that forbids
 * one, is refused with a code the client can act on — never silently allowed.
 */
export function evaluatePosRegistration(ctx: PosRegistrationContext): PosRegistrationDecision {
  const asOf = ctx.asOf ?? new Date();
  const status = ctx.license ? ctx.license.statusAt(asOf) : 'none';

  if (!ctx.license) return { allowed: true, status, code: null };

  // Re-registering a terminal that already exists never consumes another seat.
  if (ctx.isExistingTerminal) return { allowed: true, status, code: null };

  if (!ctx.license.allowMultiplePos && ctx.activePosTerminals >= 1) {
    return { allowed: false, status, code: 'LICENSE_MULTIPLE_POS_NOT_ALLOWED' };
  }

  if (ctx.activePosTerminals >= ctx.license.pointsOfSaleLimit) {
    return { allowed: false, status, code: 'LICENSE_POS_LIMIT_EXCEEDED' };
  }

  return { allowed: true, status, code: null };
}

/**
 * The license's content, as one stable string.
 *
 * Two copies of a license are "the same license" when this matches: it covers
 * everything the platform decides (number, name, status, window, limits,
 * approval) and nothing about when a copy was signed. The delivery check hashes
 * it, so re-signing the same license does not look like a new one.
 */
export function licenseContentKey(license: License): string {
  return JSON.stringify([
    license.id,
    license.companyId,
    license.licenseNumber,
    license.licenseName,
    license.storedStatus,
    license.validFrom,
    license.validTo,
    license.pointsOfSaleLimit,
    license.allowMultiplePos,
    license.approvedAt,
    license.approvedBy,
  ]);
}

/** The product's own name, used only when a tenant has no name of its own. */
export const DEFAULT_TENANT_NAME = SHARED_DEFAULT_TENANT_NAME;

export interface TenantIdentity {
  /** The name the company signed up with, kept as the fallback. */
  companyName: string | null | undefined;
  license: License | null;
}

/**
 * The single resolver for "what is this company called right now".
 *
 * Once a license is active its name is the tenant's display name; before that,
 * or when there is no license, the company's own name stands. Every surface that
 * shows a tenant name — the app header, the receipt, a report — calls this
 * instead of holding a literal, so a screen added later inherits the rule
 * instead of having to remember it.
 */
export function resolveTenantDisplayName(
  identity: TenantIdentity,
  asOf: Date = new Date(),
): string {
  return resolveDisplayName({
    companyName: identity.companyName,
    licenseName: identity.license?.licenseName ?? null,
    licenseStatus: identity.license ? identity.license.statusAt(asOf) : null,
  });
}

/**
 * A trial the platform opened for a new client.
 *
 * It is not a licence: it carries no number, no signature and no owner. It is the
 * window in which the shop may trade before it buys one, and the selling gate has
 * to treat it as tradeable or a client the master just created cannot make a sale
 * on its first day - which is not a trial, it is a dead end.
 */
export interface LiveTrial {
  /** When the trial stops being a trial. Null means it was opened without an end. */
  endsAt: Date | null;
  /** How many tills the trial allows. */
  pointsOfSaleLimit: number;
}

export interface CompanySellAccess {
  allowed: boolean;
  /** "trialing" for a live trial, the licence status for a licence, "none" for neither. */
  status: LicenseStatus | 'trialing' | 'none';
  /** Which record let the shop sell, so a caller can say so. */
  source: 'license' | 'trial' | 'none';
  /** The limit in force, from whichever record applies. */
  pointsOfSaleLimit: number | null;
  /** When the right to sell ends, from whichever record applies. */
  endsAt: Date | null;
}

/**
 * May this company sell today?
 *
 * One question, one answer, asked by the sale path, the terminal registration and
 * the master panel, so they cannot disagree about whether a shop may trade. A
 * signed licence in force wins; otherwise a live trial does; otherwise nothing.
 */
export function evaluateCompanySellAccess(
  context: { license: License | null; trial: LiveTrial | null },
  asOf: Date = new Date(),
): CompanySellAccess {
  const { license, trial } = context;

  if (license) {
    const status = license.statusAt(asOf);
    if (status === 'active') {
      return {
        allowed: true,
        status,
        source: 'license',
        pointsOfSaleLimit: license.pointsOfSaleLimit,
        endsAt: new Date(license.validTo),
      };
    }
  }

  if (trial && (trial.endsAt === null || trial.endsAt.getTime() > asOf.getTime())) {
    return {
      allowed: true,
      status: 'trialing',
      source: 'trial',
      pointsOfSaleLimit: trial.pointsOfSaleLimit,
      endsAt: trial.endsAt,
    };
  }

  return {
    allowed: false,
    status: license ? license.statusAt(asOf) : 'none',
    source: 'none',
    pointsOfSaleLimit: null,
    endsAt: null,
  };
}
