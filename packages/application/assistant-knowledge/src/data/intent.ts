import { normalizeText, tokenize } from '../normalize';
import type { BilingualText } from '../types';

/** Figures the product already computes, and only those. */
export type DataMetric =
  | 'sales_total'
  | 'transaction_count'
  | 'average_basket'
  | 'tax_total'
  | 'discount_total'
  | 'top_products'
  | 'returns_total'
  | 'inventory_valuation'
  | 'payment_split'
  | 'shift_sales'
  | 'shift_returns'
  | 'cashier_variance'
  | 'drawer_count';

export type PeriodKind =
  | 'today'
  | 'yesterday'
  | 'named_date'
  | 'this_week'
  | 'this_month'
  | 'last_7_days'
  | 'this_shift'
  | 'named_shift'
  | 'unspecified';

/** Which shift the question means, when it names one. */
export interface ShiftRef {
  readonly kind: 'current' | 'number' | 'session';
  readonly shiftNumber?: number;
  readonly shiftSessionId?: string;
}

export interface ResolvedPeriod {
  readonly kind: PeriodKind;
  /** Inclusive first day, YYYY-MM-DD. */
  readonly from: string;
  /** Inclusive last day, YYYY-MM-DD. */
  readonly to: string;
  readonly singleDay: boolean;
  /** True when the question named no period and today was assumed. */
  readonly assumed: boolean;
  readonly label: BilingualText;
  /** Set when the period is a shift. */
  readonly shiftRef?: ShiftRef;
}

/** Metrics people ask for that no report computes yet. */
export const UNSUPPORTED_METRICS: ReadonlyArray<{ label: string; patterns: readonly RegExp[] }> = [
  { label: 'profit per product', patterns: [/profit (?:per|by) product/i, /(?:ربح|هامش) (?:كل|لكل) صنف/] },
  { label: 'customer spend', patterns: [/how much did (?:a |the )?customer spend/i, /(?:العميل) (?:اشترى|صرف) بكام/] },
];

export interface DataIntent {
  readonly metric: DataMetric | 'unsupported_metric';
  /** Set when the metric is a known gap rather than a supported figure. */
  readonly unsupportedLabel?: string;
  readonly period: ResolvedPeriod;
  readonly branchHint?: string;
  readonly warehouseHint?: string;
  readonly cashierHint?: string;
}

export interface DataScope {
  readonly companyId: string;
  readonly branchId: string | null;
  readonly level: 'company' | 'branch';
  readonly label: BilingualText;
}

export interface DailySalesFigures {
  readonly date: string;
  readonly from?: string;
  readonly to?: string;
  readonly branchId: string;
  readonly totalOrders: number;
  readonly totalRevenuePiasters: number;
  readonly totalTaxPiasters: number;
  readonly totalDiscountPiasters: number;
  readonly topProducts: ReadonlyArray<{ name: string; quantity: number; revenuePiasters: number }>;
  readonly paymentMethodSplit: Readonly<Record<string, number>>;
}

export interface EmployeePerformanceFigures {
  readonly from: string;
  readonly to: string;
  readonly employees: ReadonlyArray<{
    employeeId: string;
    ordersHandled: number;
    totalSalesPiasters: number;
    totalReturnsPiasters: number;
    returnRate: number;
  }>;
}

export interface InventoryValuationFigures {
  readonly date: string;
  readonly warehouseId: string;
  readonly totalValuePiasters: number;
}

/**
 * The data the assistant may ask for. Each method maps to one existing report
 * service; nothing here aggregates anything the reports screen would compute
 * differently.
 */
export interface DataQuestionPorts {
  dailySales(input: {
    companyId: string;
    branchId: string;
    /** First day covered. */
    date: string;
    /** Inclusive last day; equal to `date` for a single day. */
    to?: string;
  }): Promise<DailySalesFigures>;
  employeePerformance(input: {
    companyId: string;
    branchId: string;
    from: string;
    to: string;
  }): Promise<EmployeePerformanceFigures>;
  inventoryValuation(input: {
    companyId: string;
    warehouseId: string;
    date: string;
  }): Promise<InventoryValuationFigures>;
  /**
   * One shift's figures, resolved the same way the shift report route resolves
   * them. Returns null when the caller may not see that shift or it does not
   * exist: the assistant then refuses rather than guessing which shift was meant.
   */
  shiftSummary(input: {
    companyId: string;
    branchId: string;
    cashierId: string;
    permissions: readonly string[];
    shiftRef: ShiftRef;
    date?: string;
  }): Promise<ShiftFigures | null>;
}

export interface ShiftFigures {
  readonly shiftSessionId: string;
  readonly shiftNumber: number | null;
  readonly status: 'open' | 'closed';
  readonly openedAt: string;
  readonly totalOrders: number;
  readonly totalRevenuePiasters: number;
  readonly paymentMethodSplit: Readonly<Record<string, number>>;
  readonly returnsCount: number;
  readonly returnsTotalPiasters: number;
  readonly openingFloatPiasters: number;
  readonly expectedCashPiasters: number;
  readonly countedCashPiasters: number | null;
  readonly variancePiasters: number | null;
}

export type DataRefusalCode =
  | 'METRIC_NOT_REPORTED'
  | 'PERIOD_NOT_REPORTED'
  | 'SCOPE_NOT_PERMITTED'
  | 'PERIOD_AMBIGUOUS'
  | 'SCOPE_AMBIGUOUS'
  | 'SHIFT_NOT_RESOLVED';

export interface DataAnswer {
  readonly kind: 'data';
  readonly metric: DataMetric | null;
  readonly answered: boolean;
  readonly text: BilingualText;
  readonly period: ResolvedPeriod | null;
  readonly scope: DataScope | null;
  /** Where the figure came from, so the answer is checkable. */
  readonly source: string;
  readonly refusalCode?: DataRefusalCode;
  readonly assumption?: BilingualText;
}

export interface DataAnswerContext {
  readonly companyId: string;
  /** The branch the asking user is working in, when they are in one. */
  readonly branchId: string | null;
  readonly permissions: readonly string[];
  readonly language: 'ar' | 'en';
  /** Warehouse for stock valuation; defaults to all warehouses. */
  readonly warehouseId?: string | null;
  /** The asking user, needed to resolve "my shift". */
  readonly cashierId?: string | null;
  readonly now?: Date;
}

const METRIC_PATTERNS: ReadonlyArray<{ metric: DataMetric; patterns: readonly RegExp[] }> = [
  {
    metric: 'cashier_variance',
    patterns: [
      /(?:cashier|shift) variance/i,
      /(?:cash )?(?:shortage|overage)/i,
      /variance/i,
      /(?:عجز|فرق|زيادة) (?:الكاش|الوردية|الدرج)/,
      /الفرق في الوردية/,
    ],
  },
  {
    metric: 'drawer_count',
    patterns: [
      /drawer (?:count|total|balance|amount)/i,
      /counted cash/i,
      /how much (?:cash )?(?:is )?in the drawer/i,
      /(?:جرد|عد|فلوس) (?:الدرج|النقدية|الكاش)/,
      /كام في الدرج/,
    ],
  },
  {
    metric: 'shift_returns',
    patterns: [/returns? (?:in|by|per) (?:this |the )?shift/i, /(?:مرتجعات|مرتجع) (?:في|خلال) الوردية/],
  },
  {
    metric: 'shift_sales',
    patterns: [
      /(?:shift) (?:sales|total|takings)/i,
      /sales (?:in|during) (?:this |the )?shift/i,
      /مبيعات الوردية/,
      /الوردية (?:رقم )?كام/,
      /الشيفت (?:ده |بتاع )?كام/,
    ],
  },
  {
    metric: 'payment_split',
    patterns: [
      /(?:payment|tender) (?:split|breakdown|mix)/i,
      /how did (?:customers |they )?pay/i,
      /(?:توزيع|طرق) (?:الدفع|التحصيل)/,
      /الناس بتدفع ازاي/,
    ],
  },
  {
    metric: 'average_basket',
    patterns: [/average (?:basket|ticket|order)/i, /متوسط (?:الفاتورة|السلة|الطلب)/],
  },
  {
    metric: 'transaction_count',
    patterns: [
      /how many (?:sales|orders|transactions|invoices)/i,
      /(?:number|count) of (?:sales|orders|transactions)/i,
      /كام (?:فاتورة|اوردر|عملية|عمليه)/,
      /عدد (?:الفواتير|العمليات|الأوردرات|الاوردرات)/,
    ],
  },
  {
    metric: 'top_products',
    patterns: [/top (?:selling )?products?/i, /best sell/i, /اكتر (?:منتج|اصناف|أصناف)/, /افضل (?:منتج|اصناف|أصناف)/],
  },
  {
    metric: 'tax_total',
    patterns: [/\b(?:vat|tax)\b.*(?:total|amount|collected)?/i, /(?:ضريبة|الضريبة)/],
  },
  {
    metric: 'discount_total',
    patterns: [/discount/i, /(?:خصم|الخصم|خصومات)/],
  },
  {
    metric: 'returns_total',
    patterns: [/returns?/i, /refunds?/i, /(?:مرتجعات|مرتجع|استرجاع)/],
  },
  {
    metric: 'inventory_valuation',
    patterns: [
      /(?:value|worth) of (?:my |the )?(?:stock|inventory)/i,
      /inventory valuation/i,
      /قيمة (?:المخزون|البضاعة|البضاعه)/,
    ],
  },
  {
    metric: 'sales_total',
    patterns: [
      /how much did (?:i|we) sell/i,
      /(?:total )?sales/i,
      /revenue/i,
      /turnover/i,
      /(?:مبيعات|مبيعت|مبيعاتي|بعنا|البيع|ايراد|إيراد)/,
    ],
  },
];

/** Metrics that are about a shift and therefore imply shift scope. */
const SHIFT_METRICS = new Set<DataMetric>(['shift_sales', 'shift_returns', 'cashier_variance', 'drawer_count']);

const PERIOD_PATTERNS: ReadonlyArray<{ kind: PeriodKind; patterns: readonly RegExp[] }> = [
  { kind: 'today', patterns: [/\btoday\b/i, /(?:النهاردة|النهارده|اليوم|دلوقتي)/] },
  { kind: 'yesterday', patterns: [/\byesterday\b/i, /(?:امبارح|أمس|امس)/] },
  { kind: 'this_shift', patterns: [/\bthis shift\b/i, /\bcurrent shift\b/i, /(?:الوردية|الشيفت)/] },
  { kind: 'this_week', patterns: [/\bthis week\b/i, /(?:الاسبوع|الأسبوع)/] },
  { kind: 'this_month', patterns: [/\bthis month\b/i, /(?:الشهر|شهر)/] },
  { kind: 'last_7_days', patterns: [/\blast (?:7|seven) days\b/i, /(?:اخر|آخر) (?:7|سبع) (?:ايام|أيام)/] },
];

const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/;
const SHIFT_NUMBER = /(?:shift|وردية|شيفت)\s*(?:رقم\s*)?([0-9\u0660-\u0669]+)/i;
const SHIFT_SESSION = /\b([0-9A-HJKMNP-TV-Z]{26})\b/;
const SHIFT_CURRENT = /(?:this|current)\s+shift|الوردية\s*(?:الحالية|بتاعي|دي)|الشيفت\s*(?:الحالي|ده|بتاعي)|ورديتي/i;

/** Parses the question into a data intent, or null when it names no metric. */
const INSTRUCTIONAL = /^(?:how (?:do|can|should) i|how to|what is the (?:process|procedure)|where do i|ازاي|إزاي|كيف|طريقة|منين)/i;
const AGGREGATE_CUE = /\b(?:total|totals|how many|how much|value|amount|sum)\b|إجمالي|كام|قيمة|مجموع/i;

function hasPeriodCue(question: string): boolean {
  const normalized = normalizeText(question);
  return (
    ISO_DATE.test(question) ||
    PERIOD_PATTERNS.some(({ patterns }) => patterns.some((pattern) => pattern.test(question) || pattern.test(normalized)))
  );
}

export function parseDataIntent(question: string, now: Date = new Date()): DataIntent | null {
  // "How do I take a return" is a question about the product, not about
  // figures. An instructional question only counts as a data question when it
  // also names a period or asks for an aggregate.
  if (INSTRUCTIONAL.test(question.trim()) && !hasPeriodCue(question) && !AGGREGATE_CUE.test(question)) {
    return null;
  }

  const unsupported = UNSUPPORTED_METRICS.find((entry) =>
    entry.patterns.some((pattern) => pattern.test(question)),
  );
  if (unsupported) {
    return {
      metric: 'unsupported_metric',
      unsupportedLabel: unsupported.label,
      period: resolvePeriod(question, now),
    };
  }

  let metric = matchMetric(question);
  if (!metric) return null;

  // "Returns" alone is a weak cue: it is also how people ask how returns work.
  if (metric === 'returns_total' && !hasPeriodCue(question) && !AGGREGATE_CUE.test(question)) return null;
  if (metric === 'returns_total') metric = 'returns_total';

  const period = resolvePeriod(question, now);

  // "How much did I sell this shift" names a shift, so it is a shift question
  // even though its wording matches the daily sales pattern.
  let resolvedMetric = metric;
  if (period.shiftRef) {
    if (metric === 'sales_total') resolvedMetric = 'shift_sales';
    else if (metric === 'returns_total') resolvedMetric = 'shift_returns';
  }
  const shiftMetric = SHIFT_METRICS.has(resolvedMetric);
  const resolvedPeriod =
    shiftMetric && !period.shiftRef
      ? {
          ...period,
          assumed: true,
          label: { en: 'the current shift (assumed)', ar: 'الوردية الحالية (افتراض)' },
          shiftRef: { kind: 'current' as const },
        }
      : period;

  return {
    metric: resolvedMetric,
    period: resolvedPeriod,
    branchHint: undefined,
    warehouseHint: undefined,
    cashierHint: undefined,
  };
}

export function matchMetric(question: string): DataMetric | null {
  const normalized = normalizeText(question);
  for (const { metric, patterns } of METRIC_PATTERNS) {
    if (patterns.some((pattern) => pattern.test(question) || pattern.test(normalized))) return metric;
  }
  return null;
}

export function resolvePeriod(question: string, now: Date = new Date()): ResolvedPeriod {
  const normalized = normalizeText(question);

  const iso = ISO_DATE.exec(question);
  if (iso) {
    const date = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return {
      kind: 'named_date',
      from: date,
      to: date,
      singleDay: true,
      assumed: false,
      label: { en: date, ar: date },
    };
  }

  const shift = resolveShiftRef(question);
  if (shift) {
    return {
      kind: shift.kind === 'current' ? 'this_shift' : 'named_shift',
      from: isoDay(now),
      to: isoDay(now),
      singleDay: true,
      assumed: false,
      label: {
        en: shift.kind === 'current' ? 'the current shift' : shift.kind === 'number' ? `shift ${shift.shiftNumber}` : `shift ${shift.shiftSessionId}`,
        ar: shift.kind === 'current' ? 'الوردية الحالية' : shift.kind === 'number' ? `الوردية رقم ${shift.shiftNumber}` : `الوردية ${shift.shiftSessionId}`,
      },
      shiftRef: shift,
    };
  }

  for (const { kind, patterns } of PERIOD_PATTERNS) {
    if (!patterns.some((pattern) => pattern.test(question) || pattern.test(normalized))) continue;
    return periodFor(kind, now);
  }

  // No period named: today, stated as an assumption rather than assumed silently.
  return { ...periodFor('today', now), assumed: true };
}

/** A shift the question names: current, a number in the branch's day, or a session id. */
export function resolveShiftRef(question: string): ShiftRef | null {
  const session = SHIFT_SESSION.exec(question);
  if (session) return { kind: 'session', shiftSessionId: session[1] };

  const numbered = SHIFT_NUMBER.exec(question);
  if (numbered) {
    const value = Number(numbered[1].replace(/[\u0660-\u0669]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))));
    if (Number.isInteger(value) && value > 0) return { kind: 'number', shiftNumber: value };
  }

  if (SHIFT_CURRENT.test(question)) return { kind: 'current' };
  return null;
}

function periodFor(kind: PeriodKind, now: Date): ResolvedPeriod {
  const today = isoDay(now);

  switch (kind) {
    case 'yesterday': {
      const date = isoDay(addDays(now, -1));
      return { kind, from: date, to: date, singleDay: true, assumed: false, label: { en: 'yesterday', ar: 'أمس' } };
    }
    case 'this_week': {
      const weekday = (now.getDay() + 6) % 7; // Monday = 0
      const from = isoDay(addDays(now, -weekday));
      return {
        kind,
        from,
        to: today,
        singleDay: from === today,
        assumed: false,
        label: { en: `this week (${from} to ${today})`, ar: `هذا الأسبوع (${from} إلى ${today})` },
      };
    }
    case 'this_month': {
      const from = isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
      return {
        kind,
        from,
        to: today,
        singleDay: from === today,
        assumed: false,
        label: { en: `this month (${from} to ${today})`, ar: `هذا الشهر (${from} إلى ${today})` },
      };
    }
    case 'last_7_days': {
      const from = isoDay(addDays(now, -6));
      return {
        kind,
        from,
        to: today,
        singleDay: false,
        assumed: false,
        label: { en: `last 7 days (${from} to ${today})`, ar: `آخر ٧ أيام (${from} إلى ${today})` },
      };
    }
    case 'this_shift':
      return { kind, from: today, to: today, singleDay: true, assumed: false, label: { en: 'this shift', ar: 'هذه الوردية' } };
    case 'today':
    default:
      return { kind: 'today', from: today, to: today, singleDay: true, assumed: false, label: { en: `today (${today})`, ar: `اليوم (${today})` } };
  }
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Tokens of the question, exported so the router can weigh a data reading. */
export function questionTokens(question: string): string[] {
  return tokenize(question);
}
