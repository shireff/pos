import type { TenderType } from '@packages/domain-sales';
import {
  DEFAULT_TENDERS as SHARED_DEFAULT_TENDERS,
  TENDER_ORDER as SHARED_TENDER_ORDER,
  enabledTendersFrom as readEnabledTenders,
} from '@packages/domain-sales';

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
 *
 * The catalogue and the fallback live in the sales domain, because the API that
 * writes the field validates against the same list. This module is the till's
 * face on it, so there is one list and not two.
 */

/**
 * The order a cashier reaches for: the two everyday methods first, then the
 * wallets, then the slower ones. Filtering keeps this order, so a shop with
 * everything enabled sees the same grid it saw yesterday.
 */
export const TENDER_ORDER: readonly TenderType[] = SHARED_TENDER_ORDER;

/** What a shop takes when its record says nothing. */
export const DEFAULT_TENDERS: readonly TenderType[] = SHARED_DEFAULT_TENDERS;

/**
 * Reads the list off a company document, whichever spelling it carries.
 *
 * The document is written snake_case in the database and camelCase on the wire,
 * and this runs before the panel's field is guaranteed to exist, so both
 * spellings are accepted and a missing one is simply the default.
 */
export function enabledTendersFrom(company: unknown): TenderType[] {
  return readEnabledTenders(company);
}

/** The tenders this shop takes that this person is also allowed to record. */
export function tendersForCashier(
  company: unknown,
  can: (permission: string) => boolean,
): TenderType[] {
  return enabledTendersFrom(company).filter((tender) => can(`sales.tender.${tender}`));
}
