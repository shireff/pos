import { Result } from '@packages/shared-kernel';

/**
 * Why a candidate tenant slug was refused. The reasons are distinct because the
 * master panel has to tell the person adding a client which rule they broke.
 */
export type TenantSlugError =
  | 'empty'
  | 'too_short'
  | 'too_long'
  | 'invalid_characters'
  | 'reserved';

/**
 * Labels the platform itself owns. A tenant that took one of these would sit on a
 * hostname the platform needs (the master console, the API, mail, static assets),
 * or on a name a person would reasonably read as official.
 */
export const RESERVED_TENANT_SLUGS: ReadonlySet<string> = new Set([
  'www',
  'api',
  'app',
  'admin',
  'master',
  'platform',
  'console',
  'dashboard',
  'static',
  'assets',
  'cdn',
  'mail',
  'smtp',
  'auth',
  'login',
  'signin',
  'pos',
  'support',
  'help',
  'docs',
  'status',
  'billing',
  'payments',
  'account',
  'accounts',
  'system',
  'internal',
  'test',
  'demo',
]);

/** Lowercase letters, digits and single hyphens, starting and ending alphanumeric. */
const SLUG_BODY = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])$/;

/**
 * TenantSlug — the one identifier of a tenant.
 *
 * A tenant is a client of the platform. Its slug is unique across the platform,
 * is the left-most label of the web link the client signs in on
 * (`<slug>.<base domain>`), and is the identifier a desktop or offline install is
 * licensed for. There is no second notion of "tenant" in the system: a request's
 * tenant is always this value, and a token carries this value so a token minted
 * on one tenant's link can be rejected on another's.
 *
 * The value object is the only place the format rules live, so the master panel,
 * the API and the seed/import paths cannot disagree about what a valid slug is.
 */
export class TenantSlug {
  public static readonly MIN_LENGTH = 3;
  public static readonly MAX_LENGTH = 32;

  private constructor(public readonly value: string) {}

  /** Trims and lowercases a raw candidate. Format rules are applied by parse(). */
  public static normalize(raw: string): string {
    return raw.trim().toLowerCase();
  }

  /**
   * Parses a candidate slug. Callers get a reason rather than an exception so an
   * expected refusal at an API boundary does not have to be caught.
   */
  public static parse(raw: string): Result<TenantSlug, TenantSlugError> {
    const value = TenantSlug.normalize(raw ?? '');

    if (value.length === 0) return Result.fail<TenantSlug, TenantSlugError>('empty');
    if (value.length < TenantSlug.MIN_LENGTH)
      return Result.fail<TenantSlug, TenantSlugError>('too_short');
    if (value.length > TenantSlug.MAX_LENGTH)
      return Result.fail<TenantSlug, TenantSlugError>('too_long');
    if (!SLUG_BODY.test(value))
      return Result.fail<TenantSlug, TenantSlugError>('invalid_characters');
    if (RESERVED_TENANT_SLUGS.has(value))
      return Result.fail<TenantSlug, TenantSlugError>('reserved');

    return Result.ok<TenantSlug, TenantSlugError>(new TenantSlug(value));
  }

  /**
   * Derives a candidate slug from a client's display name, for the master panel's
   * convenience. The result still has to pass parse(), and a collision is still a
   * refusal: deriving must never silently pick a different tenant's slug.
   */
  public static fromName(name: string): Result<TenantSlug, TenantSlugError> {
    const derived = TenantSlug.normalize(name ?? '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return TenantSlug.parse(derived);
  }

  public static reconstitute(value: string): TenantSlug {
    return new TenantSlug(value);
  }

  public equals(other: TenantSlug): boolean {
    return this.value === other.value;
  }

  /**
   * The canonical web link for this tenant. The link is derived from the slug, not
   * stored beside it: one concept, one identifier, no second copy to drift.
   */
  public toLink(baseDomain: string): string {
    return `https://${this.value}.${baseDomain.replace(/^\.+|\.+$/g, '')}`;
  }

  public toString(): string {
    return this.value;
  }
}
