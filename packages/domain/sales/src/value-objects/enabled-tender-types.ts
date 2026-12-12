import type { TenderType } from './index';

/**
 * Which payment methods a shop may offer at the till.
 *
 * The platform decides this per client, in the master panel, and the company
 * document carries the answer as `enabled_tender_types`. A method that is not in
 * the list is not offered; one that is in it is an ordinary tender, recorded on
 * the invoice as the way the sale was paid and nothing more.
 *
 * The list is the same enum the sales model already uses, so a value can never be
 * a method the till could not record. It is a runtime array as well as a type
 * because the panel, the API and the shells all have to agree on the order and
 * the spelling, and three copies of a list is how they stop agreeing.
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
] as const;

/**
 * What a client gets until the platform says otherwise: cash and card.
 *
 * A shop that has never been configured still has to take money, and those two
 * are the methods every shop has. The default is applied on both ends from this
 * one constant, so a fresh client and an existing row agree.
 */
export const DEFAULT_TENDERS: readonly TenderType[] = ['cash', 'card'] as const;

/** The catalogue under the name the settings side reads it by. */
export const TENDER_TYPES = TENDER_ORDER;
/** The default under the name the settings side reads it by. */
export const DEFAULT_ENABLED_TENDER_TYPES = DEFAULT_TENDERS;

export function isTenderType(value: unknown): value is TenderType {
  return typeof value === 'string' && (TENDER_ORDER as readonly string[]).includes(value);
}

/**
 * The enabled methods for a company row, in the catalogue's order.
 *
 * Anything the row does not hold, or holds as something that is not a method the
 * till can record, reads as the default: a shop is never left with no way to be
 * paid, and a stored typo cannot remove cash. An empty list is a row that has
 * never been configured, not a shop that takes nothing.
 */
export function enabledTendersFrom(row: unknown): TenderType[] {
  const record = (row ?? null) as Record<string, unknown> | null;
  const stored = record?.enabledTenderTypes ?? record?.enabled_tender_types;
  if (!Array.isArray(stored)) return [...DEFAULT_TENDERS];
  const known = new Set(stored.filter(isTenderType));
  if (known.size === 0) return [...DEFAULT_TENDERS];
  return TENDER_ORDER.filter((tender) => known.has(tender));
}

/**
 * A list a platform admin may save: known methods only, in catalogue order, and
 * never empty.
 *
 * Returns null when the input cannot be stored as it stands, so the caller can
 * refuse it with a message instead of silently writing a shop that cannot take a
 * payment.
 */
export function normalizeTenderTypes(input: unknown): TenderType[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  if (!input.every(isTenderType)) return null;
  const chosen = new Set(input);
  return TENDER_ORDER.filter((tender) => chosen.has(tender));
}

/** The same read under the name the settings side was written against. */
export const resolveEnabledTenderTypes = enabledTendersFrom;
