import type { CreditLedgerEntry } from '../entities';

/**
 * How old a customer's debt is, read from the entries that created it.
 *
 * A wholesaler lives on credit, so the question he asks every morning is not
 * "how much do they owe" but "how much of it is late, and how late". That answer
 * can only come from the charges themselves: each charge carries the date it was
 * due, and each payment has to be applied to the oldest charge still open, the
 * way a shop's own ledger book does it. Summing charges and subtracting payments
 * would give the right total and the wrong ageing, because nothing would say
 * which charge the money actually settled.
 *
 * The buckets are the ones an accountant reads: not yet due, then 1-30, 31-60,
 * 61-90 and over 90 days past the due date.
 */
export type AgeingBucketKey = 'current' | '1-30' | '31-60' | '61-90' | '90+';

export interface AgeingBucket {
  key: AgeingBucketKey;
  /** Arabic first, because this is printed on the shop's own paper. */
  labelAr: string;
  labelEn: string;
  amountPiasters: number;
}

export interface CustomerAgeingRow {
  customerId: string;
  balancePiasters: number;
  buckets: AgeingBucket[];
  /** The due date of the oldest charge still open, or null when nothing is owed. */
  oldestDueDate: string | null;
  /** Days past due of the oldest open charge; 0 while nothing is overdue. */
  oldestDaysOverdue: number;
}

export interface AgeingTotals {
  balancePiasters: number;
  buckets: AgeingBucket[];
}

export interface AgeingResult {
  asOf: string;
  rows: CustomerAgeingRow[];
  totals: AgeingTotals;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const BUCKETS: ReadonlyArray<{ key: AgeingBucketKey; labelAr: string; labelEn: string; from: number; to: number }> = [
  { key: 'current', labelAr: 'غير مستحق', labelEn: 'Not yet due', from: -Infinity, to: 0 },
  { key: '1-30', labelAr: 'متأخر ١ إلى ٣٠ يوم', labelEn: '1-30 days overdue', from: 1, to: 30 },
  { key: '31-60', labelAr: 'متأخر ٣١ إلى ٦٠ يوم', labelEn: '31-60 days overdue', from: 31, to: 60 },
  { key: '61-90', labelAr: 'متأخر ٦١ إلى ٩٠ يوم', labelEn: '61-90 days overdue', from: 61, to: 90 },
  { key: '90+', labelAr: 'متأخر أكثر من ٩٠ يوم', labelEn: 'Over 90 days overdue', from: 91, to: Infinity },
];

function bucketFor(daysOverdue: number): AgeingBucketKey {
  for (const bucket of BUCKETS) {
    if (daysOverdue >= bucket.from && daysOverdue <= bucket.to) return bucket.key;
  }
  return '90+';
}

function emptyBuckets(): AgeingBucket[] {
  return BUCKETS.map((b) => ({ key: b.key, labelAr: b.labelAr, labelEn: b.labelEn, amountPiasters: 0 }));
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (Number.isNaN(from) || Number.isNaN(to)) return 0;
  return Math.floor((to - from) / DAY_MS);
}

type AgeingEntry = Pick<CreditLedgerEntry, 'customerId' | 'amountPiasters' | 'dueDate' | 'occurredAt'>;

/**
 * Ages every customer's open charges at a moment in time.
 *
 * `entries` may be unsorted; charges are settled oldest first, so the caller does
 * not have to decide the allocation rule and cannot decide it differently.
 */
export class CreditAgeingService {
  public static age(input: { entries: ReadonlyArray<AgeingEntry>; asOf: string }): AgeingResult {
    const byCustomer = new Map<string, AgeingEntry[]>();
    for (const entry of input.entries) {
      const list = byCustomer.get(entry.customerId) ?? [];
      list.push(entry);
      byCustomer.set(entry.customerId, list);
    }

    const rows: CustomerAgeingRow[] = [];
    for (const [customerId, entries] of byCustomer) {
      const row = CreditAgeingService.ageOne(customerId, entries, input.asOf);
      if (row.balancePiasters !== 0 || row.buckets.some((b) => b.amountPiasters !== 0)) rows.push(row);
    }
    rows.sort((a, b) => b.balancePiasters - a.balancePiasters || a.customerId.localeCompare(b.customerId));

    const totals = emptyBuckets();
    let balancePiasters = 0;
    for (const row of rows) {
      balancePiasters += row.balancePiasters;
      for (const bucket of row.buckets) {
        const target = totals.find((t) => t.key === bucket.key);
        if (target) target.amountPiasters += bucket.amountPiasters;
      }
    }

    return { asOf: input.asOf, rows, totals: { balancePiasters, buckets: totals } };
  }

  private static ageOne(customerId: string, entries: ReadonlyArray<AgeingEntry>, asOf: string): CustomerAgeingRow {
    const ordered = [...entries].sort((a, b) => {
      const byTime = Date.parse(a.occurredAt) - Date.parse(b.occurredAt);
      if (byTime !== 0) return byTime;
      // A charge and a payment stamped at the same instant: the charge exists
      // first, so the payment has something to settle. Otherwise an over-payment
      // would leave a phantom credit next to an unpaid charge.
      if (a.amountPiasters >= 0 && b.amountPiasters < 0) return -1;
      if (a.amountPiasters < 0 && b.amountPiasters >= 0) return 1;
      return 0;
    });

    // Each open charge, oldest first, with what is still unpaid on it.
    const open: { amountPiasters: number; dueDate: string }[] = [];
    for (const entry of ordered) {
      if (entry.amountPiasters >= 0) {
        open.push({ amountPiasters: entry.amountPiasters, dueDate: entry.dueDate ?? entry.occurredAt });
        continue;
      }
      // A payment or credit note settles the oldest debt first.
      let remaining = -entry.amountPiasters;
      for (const charge of open) {
        if (remaining <= 0) break;
        const applied = Math.min(charge.amountPiasters, remaining);
        charge.amountPiasters -= applied;
        remaining -= applied;
      }
      if (remaining > 0) {
        // Money on account with nothing open to settle: it is a credit balance,
        // and it belongs in the ageing rather than vanishing.
        open.push({ amountPiasters: -remaining, dueDate: entry.dueDate ?? entry.occurredAt });
      }
    }

    const buckets = emptyBuckets();
    let balancePiasters = 0;
    let oldestDueDate: string | null = null;
    let oldestDaysOverdue = 0;
    for (const charge of open) {
      if (charge.amountPiasters === 0) continue;
      balancePiasters += charge.amountPiasters;
      const daysOverdue = Math.max(0, daysBetween(charge.dueDate, asOf));
      const key = charge.amountPiasters > 0 ? bucketFor(daysOverdue) : 'current';
      const bucket = buckets.find((b) => b.key === key);
      if (bucket) bucket.amountPiasters += charge.amountPiasters;
      if (charge.amountPiasters > 0 && (oldestDueDate === null || daysOverdue > oldestDaysOverdue)) {
        oldestDueDate = charge.dueDate;
        oldestDaysOverdue = daysOverdue;
      }
    }

    return { customerId, balancePiasters, buckets, oldestDueDate, oldestDaysOverdue };
  }
}
