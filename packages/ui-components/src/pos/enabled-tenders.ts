import type { TenderType } from '@packages/domain-sales';

/**
 * Which payment methods this shop takes.
 *
 * The owner decides per client: a shop may say "cash and card and nothing
 * else", and the till must not offer the rest — not greyed out, absent. The
 * list comes from the company document, so the counter follows the contract the
 * shop signed rather than every method the product can post.
 *
 * Two rules make this safe at a counter:
 * - a shop with no value takes cash and card, which is what every till did
 *   before the setting existed, so nothing changes for the shops that never
 *   touched it;
 * - a value the sales model does not know is dropped rather than rendered: a
 *   button that posts an unknown tender would fail at the server, in front of
 *   the customer.
 */

/**
 * The order a cashier reaches for: the two everyday methods first, then the
 * wallets, then the slower ones. Filtering keeps this order, so a shop with
 * everything enabled sees the same grid it saw yesterday.
 */
export const TENDER_ORDER: readonly TenderType[] = [
  'cash',
  'card',
  'vodafone_cash',
  'orange_cash',
  'etisalat_cash',
  'we_pay',
  'instapay',
  'bank_transfer',
  'customer_credit',
  'store_credit',
];

/** What a shop takes when its record says nothing. */
export const DEFAULT_TENDERS: readonly TenderType[] = ['cash', 'card'];

const KNOWN = new Set<string>(TENDER_ORDER);

function isTenderType(value: unknown): value is TenderType {
  return typeof value === 'string' && KNOWN.has(value);
}

/**
 * Reads the list off a company document, whichever spelling it carries.
 *
 * The document is written snake_case in the database and camelCase on the wire,
 * and this runs before the panel's field is guaranteed to exist, so both
 * spellings are accepted and a missing one is simply the default.
 */
export function enabledTendersFrom(company: unknown): TenderType[] {
  if (!company || typeof company !== 'object') return [...DEFAULT_TENDERS];
  const record = company as Record<string, unknown>;
  const raw = record.enabledTenderTypes ?? record.enabled_tender_types;
  if (!Array.isArray(raw)) return [...DEFAULT_TENDERS];

  const wanted = new Set<TenderType>();
  for (const value of raw) if (isTenderType(value)) wanted.add(value);

  // An empty or entirely unknown list would leave the counter unable to take
  // money at all, which is a dead end for the cashier and the customer: fall
  // back to the default rather than render an empty grid.
  if (wanted.size === 0) return [...DEFAULT_TENDERS];

  return TENDER_ORDER.filter((tender) => wanted.has(tender));
}

/** The tenders this shop takes that this person is also allowed to record. */
export function tendersForCashier(
  company: unknown,
  can: (permission: string) => boolean,
): TenderType[] {
  return enabledTendersFrom(company).filter((tender) => can(`sales.tender.${tender}`));
}
