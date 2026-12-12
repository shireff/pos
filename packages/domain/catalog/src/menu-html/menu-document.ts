/**
 * The menu a shop hands to a customer (docs/Menu_Web.md).
 *
 * A restaurant prints as many copies as it has tables, and it prints them at the
 * shop, not at a print shop: no internet, no hosting, no designer. So the menu is
 * a document built from the catalogue as it stands at that moment, and the file
 * that comes out of it opens anywhere — from a USB stick, from a phone, from a
 * laptop with no network — and prints as a page a customer can hold.
 *
 * That gives three rules this model exists to enforce:
 *
 *  1. The document is self-contained. It carries its own stylesheet and its own
 *     pictures, and it never names anything it would have to fetch: a menu that
 *     opens as unstyled text on the shop's laptop was generated wrong, and the
 *     test says so by refusing any external reference.
 *  2. It is built from a snapshot, not from the live catalogue. The same catalogue
 *     always produces the same file, so regenerating it replaces the previous one
 *     instead of quietly producing a different menu under the same name.
 *  3. The link it carries is the shop's own. Offline is the default case for the
 *     shops this is sold to, so the local address is a first-class mode and not a
 *     fallback: a table card whose QR points at a public site stops working the
 *     moment the shop's internet does.
 */

/** One item on the menu. */
export interface MenuItem {
  readonly name: string;
  /** Optional line under the name: what is in it, how it is made. */
  readonly description?: string;
  /** Price in piasters. Zero is a real price on a menu (a complimentary item). */
  readonly pricePiasters: number;
  /** The item's picture, already embedded as a data URI so the file needs nothing. */
  readonly imageDataUri?: string;
  /** Printed small, for a shop that wants its codes visible. */
  readonly sku?: string;
}

/** A group of items under one heading, e.g. "مشروبات ساخنة". */
export interface MenuSection {
  readonly name: string;
  /** Optional note under the heading, e.g. "يقدم مع الخبز". */
  readonly note?: string;
  readonly items: readonly MenuItem[];
}

/** Who the menu belongs to. */
export interface MenuShop {
  readonly companyName: string;
  readonly branchName?: string;
  readonly address?: string;
  readonly phone?: string;
  /** ISO-4217 code, printed beside each price. */
  readonly currencyCode: string;
}

/**
 * Where a customer who scans the code ends up.
 *
 * `local` is the shop's own machine on its own network; `online` is the public
 * link the platform serves. Both are ordinary http(s) URLs, which is all a QR
 * carries, and the mode is kept so the document can say which one it printed.
 */
export interface MenuLink {
  readonly mode: 'local' | 'online';
  readonly url: string;
}

/** A menu as it was generated. */
export interface MenuDocument {
  readonly shop: MenuShop;
  readonly sections: readonly MenuSection[];
  /** ISO-8601 instant the menu was generated. */
  readonly generatedAt: string;
  /** IANA timezone, so the printed date is the shop's date, not the server's. */
  readonly timeZone: string;
  /** Language the headings and the closing line are printed in. */
  readonly locale: 'ar' | 'en';
  readonly link: MenuLink;
  /** Optional closing line, e.g. "شكراً لزيارتكم". */
  readonly footerNote?: string;
}

/** Raised when a link cannot be printed on a card. */
export class MenuLinkError extends Error {
  public readonly code: 'not-a-url' | 'unreachable-address' | 'missing-slug' | 'missing-base';

  public constructor(code: MenuLinkError['code'], message: string) {
    super(message);
    this.name = 'MenuLinkError';
    this.code = code;
  }
}

/** Normalises a slug so two spellings of one shop cannot produce two menus. */
export function menuSlug(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  if (slug === '') throw new MenuLinkError('missing-slug', 'A menu link needs a shop slug.');
  return slug;
}

/** The address a phone on the shop's own network can reach. */
export function buildLocalMenuUrl(input: { host: string; port: number; slug: string }): MenuLink {
  const host = input.host.trim();
  if (host === '' || /\s/.test(host)) {
    throw new MenuLinkError('not-a-url', `"${input.host}" is not a host address.`);
  }
  if (/^(localhost|127\.0\.0\.1|::1)$/i.test(host)) {
    throw new MenuLinkError(
      'unreachable-address',
      "A phone cannot reach 127.0.0.1. Use the machine's address on the shop network, for example 192.168.1.20.",
    );
  }
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    throw new MenuLinkError('not-a-url', `"${input.port}" is not a port number.`);
  }
  return { mode: 'local', url: `http://${host}:${input.port}/menu/${menuSlug(input.slug)}` };
}

/** The public link the platform serves, with no login. */
export function buildOnlineMenuUrl(input: { baseUrl: string; slug: string }): MenuLink {
  const base = input.baseUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(base)) {
    throw new MenuLinkError('missing-base', `"${input.baseUrl}" is not an http(s) address.`);
  }
  return { mode: 'online', url: `${base}/m/${menuSlug(input.slug)}` };
}
