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
  | 'inventory_valuation';

export type PeriodKind =
  | 'today'
  | 'yesterday'
  | 'named_date'
  | 'this_week'
  | 'this_month'
  | 'last_7_days'
  | 'this_shift'
  | 'unspecified';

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
}

/** Metrics people ask for that no report computes yet. */
export const UNSUPPORTED_METRICS: ReadonlyArray<{ label: string; patterns: readonly RegExp[] }> = [
  { label: 'cashier variance', patterns: [/cashier variance/i, /shift variance/i, /(?:عجز|فرق) (?:الكاش|الوردية|الدرج)/] },
  { label: 'drawer count', patterns: [/drawer (?:count|total|balance)/i, /(?:جرد|عد) (?:الدرج|النقدية)/] },
  { label: 'profit per product', patterns: [/profit (?:per|by) product/i, /(?:ربح|هامش) (?:كل|لكل) صنف/] },
  { label: 'customer spend', patterns: [/how much did (?:a |the )?customer spend/i, /(?:العميل) (?:اشترى|صرف) بكام/] },
  { label: 'returns by shift', patterns: [/returns? (?:in|by|per) (?:this |the )?shift/i, /(?:مرتجعات) (?:في|خلال) الوردية/] },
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
}

export type DataRefusalCode =
  | 'METRIC_NOT_REPORTED'
  | 'PERIOD_NOT_REPORTED'
  | 'SCOPE_NOT_PERMITTED'
  | 'PERIOD_AMBIGUOUS'
  | 'SCOPE_AMBIGUOUS';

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
  readonly now?: Date;
}

const METRIC_PATTERNS: ReadonlyArray<{ metric: DataMetric; patterns: readonly RegExp[] }> = [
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

const PERIOD_PATTERNS: ReadonlyArray<{ kind: PeriodKind; patterns: readonly RegExp[] }> = [
  { kind: 'today', patterns: [/\btoday\b/i, /(?:النهاردة|النهارده|اليوم|دلوقتي)/] },
  { kind: 'yesterday', patterns: [/\byesterday\b/i, /(?:امبارح|أمس|امس)/] },
  { kind: 'this_shift', patterns: [/\bthis shift\b/i, /\bcurrent shift\b/i, /(?:الوردية|الشيفت)/] },
  { kind: 'this_week', patterns: [/\bthis week\b/i, /(?:الاسبوع|الأسبوع)/] },
  { kind: 'this_month', patterns: [/\bthis month\b/i, /(?:الشهر|شهر)/] },
  { kind: 'last_7_days', patterns: [/\blast (?:7|seven) days\b/i, /(?:اخر|آخر) (?:7|سبع) (?:ايام|أيام)/] },
];

const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/;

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

  return {
    metric,
    period: resolvePeriod(question, now),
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

  for (const { kind, patterns } of PERIOD_PATTERNS) {
    if (!patterns.some((pattern) => pattern.test(question) || pattern.test(normalized))) continue;
    return periodFor(kind, now);
  }

  // No period named: today, stated as an assumption rather than assumed silently.
  return { ...periodFor('today', now), assumed: true };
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
