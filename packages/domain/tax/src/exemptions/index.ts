/**
 * The exemption schedules, one list per market.
 *
 * A tenant's market comes from its own settings, and the picker only ever shows
 * that market's list: a shop in Cairo must not be offered a ZATCA category, and
 * a shop in Riyadh must not be offered an Egyptian one. The guard for that is
 * `findEntry`, which refuses a code that belongs to another market instead of
 * quietly resolving it.
 */
import { EGYPT_EXEMPTIONS } from './egypt';
import { SAUDI_EXEMPTIONS } from './saudi';
import type { ExemptionEntry, TaxMarket, TaxMarketProfile, TaxTreatment } from './types';

export * from './types';
export { EGYPT_EXEMPTIONS } from './egypt';
export { SAUDI_EXEMPTIONS } from './saudi';

/** What each market's schedule hangs off. */
export const TAX_MARKETS: Readonly<Record<TaxMarket, TaxMarketProfile>> = {
  EG: {
    market: 'EG',
    nameAr: 'مصر',
    nameEn: 'Egypt',
    currencyCode: 'EGP',
    standardRateBasisPoints: 1400,
    regulatorAr: 'مصلحة الضرائب المصرية',
    regulatorEn: 'Egyptian Tax Authority',
  },
  SA: {
    market: 'SA',
    nameAr: 'السعودية',
    nameEn: 'Saudi Arabia',
    currencyCode: 'SAR',
    standardRateBasisPoints: 1500,
    regulatorAr: 'هيئة الزكاة والضريبة والجمارك',
    regulatorEn: 'Zakat, Tax and Customs Authority (ZATCA)',
  },
};

/** The vendored schedule for each market. */
export const EXEMPTION_SCHEDULES: Readonly<Record<TaxMarket, readonly ExemptionEntry[]>> = {
  EG: EGYPT_EXEMPTIONS,
  SA: SAUDI_EXEMPTIONS,
};

/** The entries a tenant in this market may choose from, in schedule order. */
export function entriesForMarket(market: TaxMarket): readonly ExemptionEntry[] {
  return EXEMPTION_SCHEDULES[market];
}

/**
 * Looks up an entry by its code, inside one market only.
 *
 * Returns null when the code is unknown *or* belongs to another market: a
 * product in an Egyptian tenant cannot carry a Saudi category, because the two
 * schedules are different law and the invoice would state the wrong provision.
 */
export function findEntry(market: TaxMarket, code: string): ExemptionEntry | null {
  const entry = entriesForMarket(market).find((candidate) => candidate.code === code);
  return entry ?? null;
}

/**
 * Looks an entry up by its code alone, across both schedules.
 *
 * Codes are unique across markets and market-prefixed, so this is safe for the
 * places that hold only the code a sale recorded (a printed line, a stored
 * order) and need the provision to print beside it. It is not the picker's
 * lookup: choosing an entry must go through `findEntry`, which refuses a code
 * from the wrong market.
 */
export function findEntryByCode(code: string): ExemptionEntry | null {
  for (const schedule of Object.values(EXEMPTION_SCHEDULES)) {
    const entry = schedule.find((candidate) => candidate.code === code);
    if (entry) return entry;
  }
  return null;
}

/** True when the treatment is one the schedule can supply (i.e. not standard). */
export function isExemptionTreatment(
  treatment: TaxTreatment,
): treatment is Exclude<TaxTreatment, 'standard'> {
  return treatment === 'exempt' || treatment === 'zero_rated';
}
