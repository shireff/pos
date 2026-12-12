/**
 * The shape of a vendored exemption schedule.
 *
 * Two rules decide everything here:
 *
 *  1. Nothing is fetched at runtime. A shop with no internet must still be able
 *     to pick a category, so the schedules are data in the build (see
 *     `egypt.ts` and `saudi.ts`).
 *  2. Every entry carries its own statutory anchor. A shop that marks an item
 *     exempt has to be able to show an inspector which article put it there, so
 *     an entry without a law, a provision and a source URL does not compile.
 *
 * The wording is the statute's, not ours: `officialTextAr` is the text of the
 * provision as published. `labelAr` / `labelEn` are the short shop-facing names
 * that appear in the dropdown, and `splitOf` records the statutory item a short
 * name was carved out of when the law's own wording is too broad to pick from.
 */

/** The markets the product ships a schedule for. One list per market. */
export type TaxMarket = 'EG' | 'SA';

/**
 * How a line is taxed.
 *
 * `exempt` and `zero_rated` are deliberately separate values, because they are
 * separate things on an invoice and in a return:
 *  - `exempt`: no tax is charged at all; input tax on related purchases is not
 *    recoverable.
 *  - `zero_rated`: the supply is taxable at 0%; the tax line is present and
 *    reads zero, and input tax is recoverable.
 * A ZATCA invoice that shows an exempt supply as zero-rated (or the reverse) is
 * wrong on its face, so the distinction is carried from the schedule all the
 * way to the printed document instead of being flattened into "no tax".
 */
export type TaxTreatment = 'standard' | 'exempt' | 'zero_rated';

/** A treatment a product may be marked with. `standard` is the absence of one. */
export type ExemptionTreatment = Exclude<TaxTreatment, 'standard'>;

/** Where an entry comes from, in the words a shop can defend. */
export interface ExemptionReference {
  /** The instrument, in Arabic, e.g. "قانون الضريبة على القيمة المضافة رقم 67 لسنة 2016". */
  readonly law: string;
  /** The same instrument in English. */
  readonly lawEn: string;
  /** The provision inside it, e.g. "البند 19 من قائمة السلع والخدمات المعفاة المرفقة بالقانون". */
  readonly provision: string;
  /** The same provision in English. */
  readonly provisionEn: string;
  /** The amending instrument that last changed this entry, when there is one. */
  readonly amendedBy?: string;
  readonly amendedByEn?: string;
  /** The official page the text was read from. */
  readonly sourceUrl: string;
}

/** One pickable line in the exemption dropdown. */
export interface ExemptionEntry {
  /**
   * Stable identifier stored on the product. It never changes when the law is
   * renumbered or reworded, because a stored exemption must keep pointing at
   * the entry the shop actually chose.
   */
  readonly code: string;
  readonly market: TaxMarket;
  readonly treatment: ExemptionTreatment;
  /** Short shop-facing name in Arabic (the product default language). */
  readonly labelAr: string;
  /** Short shop-facing name in English. */
  readonly labelEn: string;
  /** The provision's own wording, verbatim, so a shop can match its goods to it. */
  readonly officialTextAr: string;
  readonly reference: ExemptionReference;
  /**
   * Set when this entry is one recognisable slice of a broader statutory item.
   * The value is the code of the statutory item it was carved out of, and the
   * parent item is not offered in the dropdown itself.
   */
  readonly splitOf?: string;
  /**
   * A short caveat the picker shows under the entry, when the provision alone
   * would mislead (an expired sunset clause, a scope the shop still has to
   * check). Never a substitute for the statutory wording.
   */
  readonly noteAr?: string;
  readonly noteEn?: string;
}

/** A market's tax frame: what the schedule hangs off. */
export interface TaxMarketProfile {
  readonly market: TaxMarket;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly currencyCode: string;
  /** The standard rate the exemption is an exception to, in basis points. */
  readonly standardRateBasisPoints: number;
  readonly regulatorAr: string;
  readonly regulatorEn: string;
}
