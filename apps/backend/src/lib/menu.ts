import {
  buildLocalMenuUrl,
  buildOnlineMenuUrl,
  menuSlug,
  type MenuDocument,
  type MenuItem,
  type MenuLink,
  type MenuSection,
} from '@packages/domain-catalog';
import { getMongoDb } from './cloud-db';
import { MongoCategoryRepository, MongoProductRepository } from './mongo-catalog-repository';
import { settingsService } from './settings';

/**
 * The menu a visitor reaches by scanning a code (docs/Menu_Web.md).
 *
 * One document, two addresses:
 *
 *   /menu/<slug>  the shop's own machine on the shop network. Always on, because
 *                 offline is the case this is built for.
 *   /m/<slug>     the platform's public address. Off until the platform has
 *                 granted it to this client and the owner has switched it on, and
 *                 it answers "not found" otherwise, so a shop that has not bought
 *                 it does not look like a shop with an empty menu.
 *
 * Both serve what the catalogue holds at that moment, so a customer reads today's
 * prices rather than a copy someone forgot to regenerate.
 */

export const PUBLIC_MENU_SETTING = 'catalog.menu.public.enabled';
export const LOCAL_ADDRESS_SETTING = 'catalog.menu.localAddress';

/** What the menu needs to know about the shop. */
export interface MenuCompany {
  readonly companyId: string;
  readonly slug: string;
  readonly name: string;
  readonly currencyCode: string;
  readonly locale: 'ar' | 'en';
  readonly timeZone: string;
}

/** The shop behind a public address, or null when no shop holds that address. */
export async function findMenuCompanyBySlug(value: string): Promise<MenuCompany | null> {
  let slug: string;
  try {
    slug = menuSlug(value);
  } catch {
    return null;
  }
  const db = await getMongoDb();
  const doc = await db
    .collection<Record<string, unknown>>('companies')
    .findOne({ slug, is_deleted: { $ne: true } });
  if (!doc) return null;
  return {
    companyId: String(doc._id),
    slug,
    name: typeof doc.name === 'string' ? doc.name : '',
    currencyCode: typeof doc.default_currency === 'string' ? doc.default_currency : 'EGP',
    locale: doc.default_language === 'ar' ? 'ar' : 'en',
    timeZone: typeof doc.timezone === 'string' && doc.timezone !== '' ? doc.timezone : 'Africa/Cairo',
  };
}

/**
 * Whether the public menu is live for this shop.
 *
 * Two things have to be true and they are not the same thing: the platform grants
 * the feature to this client, and the owner switches it on. The settings service
 * owns that precedence, so a hand-written API call cannot switch on a feature the
 * platform has not sold.
 */
export async function isPublicMenuLive(companyId: string): Promise<boolean> {
  if (!(await settingsService.isGranted(companyId, PUBLIC_MENU_SETTING))) return false;
  return settingsService.isEnabled(companyId, null, PUBLIC_MENU_SETTING);
}

/**
 * The shop's own address, as the owner entered it once.
 *
 * Nothing here probes the network: an address that was guessed prints a code that
 * does not work, and the customer is the one who finds out.
 */
export async function localMenuLink(company: MenuCompany): Promise<MenuLink | null> {
  const setting = await settingsService.resolveOne(company.companyId, null, LOCAL_ADDRESS_SETTING);
  const address = String(setting.value ?? '').trim();
  if (address === '') return null;
  const separator = address.lastIndexOf(':');
  const host = separator === -1 ? address : address.slice(0, separator);
  const port = separator === -1 ? 80 : Number(address.slice(separator + 1));
  try {
    return buildLocalMenuUrl({ host, port, slug: company.slug });
  } catch {
    // A malformed address is a setting the owner has to fix, not a crash for the
    // customer standing at the table.
    return null;
  }
}

/** The public address the platform serves for this shop. */
export function publicMenuLink(company: MenuCompany): MenuLink {
  return buildOnlineMenuUrl({
    baseUrl: process.env.PUBLIC_MENU_BASE_URL ?? '',
    slug: company.slug,
  });
}

/** A picture the page can carry inside itself. A remote one would break offline. */
function embeddedImage(imageUrl: string | null): string | undefined {
  return imageUrl !== null && imageUrl.startsWith('data:image/') ? imageUrl : undefined;
}

/** The heading for items that sit in no category. */
const UNCATEGORISED = { ar: 'أخرى', en: 'Other' } as const;

/** The menu as the catalogue stands right now. */
export async function buildMenuDocument(
  company: MenuCompany,
  link: MenuLink,
): Promise<MenuDocument> {
  const [categories, products] = await Promise.all([
    new MongoCategoryRepository().findAll(company.companyId),
    new MongoProductRepository().findAll(company.companyId, { isDeleted: false }),
  ]);

  const byCategory = new Map<string, MenuItem[]>();
  for (const product of products) {
    const variant = product.variants[0];
    // A product with no variant has no price to print, and a menu line without a
    // price is worse than no line at all.
    if (!variant) continue;
    const item: MenuItem = {
      name: product.name,
      description: product.description || undefined,
      pricePiasters: variant.pricePiasters,
      imageDataUri: embeddedImage(product.imageUrl),
      sku: variant.sku || undefined,
    };
    const key = product.categoryId ?? '';
    const items = byCategory.get(key);
    if (items) items.push(item);
    else byCategory.set(key, [item]);
  }

  const sections: MenuSection[] = [];
  for (const category of [...categories].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const items = byCategory.get(category.id);
    if (!items || items.length === 0) continue;
    const name = company.locale === 'ar' ? category.name.ar : (category.name.en ?? category.name.ar);
    sections.push({ name, items });
  }
  const rest = byCategory.get('');
  if (rest && rest.length > 0) {
    sections.push({ name: UNCATEGORISED[company.locale], items: rest });
  }

  return {
    shop: { companyName: company.name, currencyCode: company.currencyCode },
    sections,
    generatedAt: new Date().toISOString(),
    timeZone: company.timeZone,
    locale: company.locale,
    link,
  };
}

/** The menu page, ready for the browser to show with no further requests. */
export function menuHtmlResponse(html: string): Response {
  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // Generated from the live catalogue on every request, so a cached copy is a
      // stale price list waiting to happen.
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    },
  });
}

/**
 * The answer for an address that publishes nothing.
 *
 * A shop whose public menu is off and a shop that does not exist get the same
 * answer, so the address cannot be used to find out which clients the platform
 * has sold the feature to.
 */
export function menuNotFoundResponse(): Response {
  const body =
    '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset=utf-8>' +
    '<title>404</title></head><body style="font-family:system-ui;padding:2rem">' +
    '<h1 style="font-size:1.2rem">هذه القائمة غير متاحة</h1>' +
    '<p dir="ltr" style="text-align:left">This menu is not available.</p></body></html>';
  return new Response(body, {
    status: 404,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}
