import { NextRequest } from 'next/server';
import { TenantSlug } from '@packages/domain-identity';
import {
  InvalidTenantSlugError,
  TenantMismatchError,
  TenantUnresolvedError,
  UnknownTenantError,
} from './errors';
import { getMongoDb } from './cloud-db';

/**
 * Tenant resolution: which client is this request for?
 *
 * The tenant is a slug (see `TenantSlug`). It is resolved from the request itself,
 * never from anything the caller can put in a body:
 *
 *  - On the web, the client signs in on its own link — `<slug>.<base domain>` — so
 *    the left-most host label is the tenant.
 *  - A desktop or offline install is licensed for a slug and sends it in
 *    `X-Tenant-Slug`. That is the same identifier, not a second kind of tenant.
 *
 * Once resolved, the tenant must agree with the tenant in the caller's token. A
 * token minted on one client's link is rejected on another client's link even when
 * the credentials behind it are identical, which is the whole point of isolating by
 * link rather than by password.
 */
export const TENANT_HEADER = 'x-tenant-slug';

/**
 * The domain the client links hang off, e.g. `retail.example.com`, so a request to
 * `abu-tarek.retail.example.com` resolves tenant `abu-tarek`. Unset means host-based
 * resolution is off and only an explicit `X-Tenant-Slug` names a tenant — which is
 * the right default for a deployment that has not been given a domain yet.
 */
export function tenantBaseDomain(): string | null {
  const configured = process.env.TENANT_BASE_DOMAIN?.trim().replace(/^\.+|\.+$/g, '');
  return configured && configured.length > 0 ? configured.toLowerCase() : null;
}

/** The canonical web link for a tenant, as the master panel shows it. */
export function tenantLink(slug: string): string {
  const baseDomain = tenantBaseDomain();
  if (!baseDomain) {
    // No domain configured yet: the link is still expressed the same way, against
    // a placeholder the deployment fills in, rather than inventing a second shape.
    return `https://${slug}.<tenant-domain>`;
  }
  return TenantSlug.reconstitute(slug).toLink(baseDomain);
}

/** The host a request arrived on, without its port, lowercased. */
function requestHost(request: NextRequest): string {
  const header = request.headers.get('host');
  const raw = header ?? new URL(request.url).host;
  return raw.split(':')[0].toLowerCase();
}

/**
 * The tenant named by the host, or null when the host names none.
 *
 * `localhost` subdomains are honoured so the whole flow can be exercised locally
 * (`abu-tarek.localhost:3001`) without a public domain.
 */
function slugFromHost(host: string): TenantSlug | null {
  const baseDomain = tenantBaseDomain();

  if (baseDomain) {
    if (host === baseDomain) return null; // the apex serves the master console, not a tenant
    if (host.endsWith(`.${baseDomain}`)) {
      const label = host.slice(0, -(baseDomain.length + 1));
      const parsed = TenantSlug.parse(label);
      if (parsed.isFail()) throw new InvalidTenantSlugError(label, parsed.getError());
      return parsed.getValue();
    }
  }

  const labels = host.split('.');
  if (labels.length === 2 && labels[1] === 'localhost') {
    const parsed = TenantSlug.parse(labels[0]);
    if (parsed.isFail()) throw new InvalidTenantSlugError(labels[0], parsed.getError());
    return parsed.getValue();
  }

  return null;
}

/**
 * The tenant this request is for, or null when nothing in the request names one.
 *
 * The link wins over the header: if a request arrives on a client's own link, that
 * client is the tenant, whatever else the caller sends.
 */
export function resolveTenantSlug(request: NextRequest): TenantSlug | null {
  const fromHost = slugFromHost(requestHost(request));
  if (fromHost) return fromHost;

  const headerValue = request.headers.get(TENANT_HEADER);
  if (headerValue === null) return null;

  const parsed = TenantSlug.parse(headerValue);
  if (parsed.isFail()) throw new InvalidTenantSlugError(headerValue, parsed.getError());
  return parsed.getValue();
}

/** The tenant this request is for. Refuses a request that names none. */
export function requireTenantSlug(request: NextRequest): TenantSlug {
  const slug = resolveTenantSlug(request);
  if (!slug) throw new TenantUnresolvedError();
  return slug;
}

/**
 * Refuses a token whose tenant is not the tenant this request arrived on.
 *
 * When the request names no tenant (a bare API host, a script, a health check),
 * there is nothing to contradict and the token's own tenant stands. When the
 * request does name one, the two must be the same string.
 */
export function assertTenantMatchesLink(request: NextRequest, tokenTenant: string): void {
  const linkTenant = resolveTenantSlug(request);
  if (!linkTenant) return;
  if (linkTenant.value !== tokenTenant) {
    throw new TenantMismatchError(linkTenant.value, tokenTenant);
  }
}

/** A tenant as the rest of the API needs it: its slug and the company it owns. */
export interface ResolvedTenant {
  slug: string;
  companyId: string;
  name: string;
  link: string;
}

/**
 * Reads the tenant record a slug names.
 *
 * This is the one read that turns a link into a company id, so it is also the one
 * place a request's tenant stops being a string and becomes the scope every query
 * is filtered by. It reads the tenant's own record — there is no second store to
 * keep in step.
 */
export async function findTenantBySlug(slug: string): Promise<ResolvedTenant | null> {
  const db = await getMongoDb();
  const doc = await db
    .collection<Record<string, unknown>>('companies')
    .findOne({ slug, is_deleted: { $ne: true } });

  if (!doc) return null;

  return {
    slug: String(doc.slug),
    companyId: String(doc._id),
    name: String(doc.name ?? ''),
    link: tenantLink(String(doc.slug)),
  };
}

/**
 * The tenant a request is for, read from its own record. Refuses a request that
 * names no tenant, and one that names a tenant which does not exist.
 */
export async function requireTenant(request: NextRequest): Promise<ResolvedTenant> {
  const slug = requireTenantSlug(request);
  const tenant = await findTenantBySlug(slug.value);
  if (!tenant) throw new UnknownTenantError();
  return tenant;
}
