import {
  parseDataIntent,
  type DataAnswer,
  type DataAnswerContext,
  type DataMetric,
  type DataQuestionPorts,
  type DataRefusalCode,
  type DataScope,
  type ResolvedPeriod,
} from './intent';

/** The permission each metric needs, using the codes the product already defines. */
const METRIC_PERMISSION: Record<DataMetric, string> = {
  sales_total: 'reports.view.sales',
  transaction_count: 'reports.view.sales',
  average_basket: 'reports.view.sales',
  tax_total: 'reports.view.sales',
  discount_total: 'reports.view.sales',
  top_products: 'reports.view.sales',
  returns_total: 'reports.view.employees',
  inventory_valuation: 'reports.view.inventory',
};

/** Where each figure comes from, so the answer can name its source. */
const METRIC_SOURCE: Record<DataMetric, string> = {
  sales_total: 'Reports.md §2.1 daily sales summary',
  transaction_count: 'Reports.md §2.1 daily sales summary',
  average_basket: 'Reports.md §2.1 daily sales summary (revenue ÷ orders)',
  tax_total: 'Reports.md §2.1 daily sales summary',
  discount_total: 'Reports.md §2.1 daily sales summary',
  top_products: 'Reports.md §2.1 daily sales summary',
  returns_total: 'Reports.md §2.7 employee and cashier performance',
  inventory_valuation: 'Reports.md §2.3 inventory valuation',
};

/**
 * Metrics whose source report is a snapshot of one day. Sales metrics accept a
 * range because the daily sales report now aggregates one; inventory valuation
 * is a snapshot and has no range meaning.
 */
const SINGLE_DAY_ONLY = new Set<DataMetric>(['inventory_valuation']);

/**
 * DataQuestionService — answers "how much did I sell today" from the reports
 * that already exist.
 *
 * It never computes a figure its own way: every number comes from a report
 * service, and the answer always names the period, the scope and the report it
 * read. When the period or the scope is not something a report can answer, it
 * says so instead of picking one quietly.
 */
export class DataQuestionService {
  public constructor(private readonly ports: DataQuestionPorts) {}

  /** True when the question looks like a data question rather than a product one. */
  public recognizes(question: string, now: Date = new Date()): boolean {
    return parseDataIntent(question, now) !== null;
  }

  public async answer(question: string, context: DataAnswerContext): Promise<DataAnswer | null> {
    const now = context.now ?? new Date();
    const intent = parseDataIntent(question, now);
    if (!intent) return null;

    const { metric, period } = intent;
    const language = context.language;

    if (metric === 'unsupported_metric') {
      return {
        kind: 'data',
        metric: null,
        answered: false,
        text: {
          en:
            `No report computes ${intent.unsupportedLabel ?? 'that figure'} yet, so I will not invent a query that ` +
            'returns something subtly different. The closest screens are the shift reconciliation and the employee ' +
            'performance report.',
          ar:
            `مفيش تقرير بيحسب ${intent.unsupportedLabel ?? 'الرقم ده'} لحد الآن، فمش هعمل استعلام يطلع رقم مختلف شكله ` +
            'قريب. أقرب الشاشات هي تصفية الوردية وتقرير أداء الموظفين.',
        },
        period,
        scope: null,
        source: 'Reports.md §1 (no report computes this figure)',
        refusalCode: 'METRIC_NOT_REPORTED',
      };
    }

    const permission = METRIC_PERMISSION[metric];
    if (!hasPermission(context.permissions, permission)) {
      return refusal(metric, period, null, 'SCOPE_NOT_PERMITTED', language, permission);
    }

    if (period.kind === 'this_shift') {
      return refusal(metric, period, null, 'PERIOD_NOT_REPORTED', language, permission);
    }

    if (SINGLE_DAY_ONLY.has(metric) && !period.singleDay) {
      return refusal(metric, period, null, 'PERIOD_NOT_REPORTED', language, permission);
    }

    const wantsAllBranches = /all branches|كل الفروع|جميع الفروع/i.test(question);
    if (wantsAllBranches && !hasPermission(context.permissions, 'reports.all_branches')) {
      return refusal(metric, period, null, 'SCOPE_NOT_PERMITTED', language, 'reports.all_branches');
    }

    const scope = resolveScope(context, wantsAllBranches);
    if (!scope) {
      return refusal(metric, period, null, 'SCOPE_AMBIGUOUS', language, permission);
    }

    const assumption = period.assumed
      ? {
          en: 'No period was named, so today is assumed.',
          ar: 'لم تحدد فترة، فتم افتراض اليوم.',
        }
      : undefined;

    const body = await this.readMetric(metric, scope, period, context);
    const footer = {
      en: `Period: ${period.label.en} · Scope: ${scope.label.en} · Source: ${METRIC_SOURCE[metric]}`,
      ar: `الفترة: ${period.label.ar} · النطاق: ${scope.label.ar} · المصدر: ${METRIC_SOURCE[metric]}`,
    };

    return {
      kind: 'data',
      metric,
      answered: true,
      text: {
        en: `${body.en}\n\n${footer.en}${assumption ? `\n${assumption.en}` : ''}`,
        ar: `${body.ar}\n\n${footer.ar}${assumption ? `\n${assumption.ar}` : ''}`,
      },
      period,
      scope,
      source: METRIC_SOURCE[metric],
      ...(assumption ? { assumption } : {}),
    };
  }

  private async readMetric(
    metric: DataMetric,
    scope: DataScope,
    period: ResolvedPeriod,
    context: DataAnswerContext,
  ): Promise<{ en: string; ar: string }> {
    const branchId = scope.branchId ?? '';

    switch (metric) {
      case 'inventory_valuation': {
        const valuation = await this.ports.inventoryValuation({
          companyId: context.companyId,
          warehouseId: context.warehouseId ?? 'all',
          date: period.from,
        });
        const value = formatMoney(valuation.totalValuePiasters);
        return {
          en: `Stock at cost is ${value} for warehouse ${valuation.warehouseId} on ${valuation.date}.`,
          ar: `قيمة المخزون بسعر التكلفة ${value} لمخزن ${valuation.warehouseId} في ${valuation.date}.`,
        };
      }

      case 'returns_total': {
        const performance = await this.ports.employeePerformance({
          companyId: context.companyId,
          branchId,
          from: period.from,
          to: period.to,
        });
        const totalReturns = performance.employees.reduce((sum, row) => sum + row.totalReturnsPiasters, 0);
        const lines = performance.employees
          .filter((row) => row.totalReturnsPiasters > 0)
          .sort((a, b) => b.totalReturnsPiasters - a.totalReturnsPiasters)
          .slice(0, 5)
          .map((row) => `${row.employeeId}: ${formatMoney(row.totalReturnsPiasters)}`);
        return {
          en:
            `Returns in this period total ${formatMoney(totalReturns)}, summed from the per-employee rows of the ` +
            `employee performance report.${lines.length > 0 ? ` By employee: ${lines.join('; ')}.` : ''}`,
          ar:
            `إجمالي المرتجعات في هذه الفترة ${formatMoney(totalReturns)}، مجموعاً من صفوف الموظفين في تقرير أداء ` +
            `الموظفين.${lines.length > 0 ? ` حسب الموظف: ${lines.join('؛ ')}.` : ''}`,
        };
      }

      default: {
        const sales = await this.ports.dailySales({
          companyId: context.companyId,
          branchId,
          date: period.from,
          to: period.to,
        });
        const when = period.singleDay ? sales.date : `${sales.from ?? period.from} to ${sales.to ?? period.to}`;

        switch (metric) {
          case 'transaction_count':
            return {
              en: `${sales.totalOrders} orders were completed in ${when}.`,
              ar: `تم إتمام ${sales.totalOrders} عملية بيع في ${when}.`,
            };
          case 'average_basket': {
            const average = sales.totalOrders > 0 ? Math.round(sales.totalRevenuePiasters / sales.totalOrders) : 0;
            return {
              en: `The average basket for ${when} is ${formatMoney(average)} across ${sales.totalOrders} orders.`,
              ar: `متوسط الفاتورة لـ ${when} هو ${formatMoney(average)} على ${sales.totalOrders} عملية.`,
            };
          }
          case 'tax_total':
            return {
              en: `Tax recorded for ${when} is ${formatMoney(sales.totalTaxPiasters)}.`,
              ar: `الضريبة المسجلة لـ ${when} هي ${formatMoney(sales.totalTaxPiasters)}.`,
            };
          case 'discount_total':
            return {
              en: `Discounts given for ${when} total ${formatMoney(sales.totalDiscountPiasters)}.`,
              ar: `إجمالي الخصومات لـ ${when} هو ${formatMoney(sales.totalDiscountPiasters)}.`,
            };
          case 'top_products': {
            const top = sales.topProducts.slice(0, 5).map((product) => `${product.name} (${formatMoney(product.revenuePiasters)})`);
            return {
              en:
                top.length > 0
                  ? `Top products for ${when}: ${top.join('; ')}.`
                  : `The daily sales summary holds no product breakdown for ${when}.`,
              ar:
                top.length > 0
                  ? `أفضل الأصناف لـ ${when}: ${top.join('؛ ')}.`
                  : `ملخص المبيعات اليومي لا يحتوي تفصيل أصناف لـ ${when}.`,
            };
          }
          case 'sales_total':
          default:
            return {
              en: `Sales for ${when} total ${formatMoney(sales.totalRevenuePiasters)} across ${sales.totalOrders} orders.`,
              ar: `إجمالي المبيعات لـ ${when} هو ${formatMoney(sales.totalRevenuePiasters)} على ${sales.totalOrders} عملية.`,
            };
        }
      }
    }
  }
}

function resolveScope(context: DataAnswerContext, wantsAllBranches: boolean): DataScope | null {
  if (wantsAllBranches) {
    return {
      companyId: context.companyId,
      branchId: null,
      level: 'company',
      label: { en: 'all branches', ar: 'كل الفروع' },
    };
  }
  if (!context.branchId) return null;
  return {
    companyId: context.companyId,
    branchId: context.branchId,
    level: 'branch',
    label: { en: `branch ${context.branchId}`, ar: `الفرع ${context.branchId}` },
  };
}

function hasPermission(permissions: readonly string[], code: string): boolean {
  return permissions.includes(code) || permissions.includes('*');
}

function refusal(
  metric: DataMetric,
  period: ResolvedPeriod,
  scope: DataScope | null,
  code: DataRefusalCode,
  language: 'ar' | 'en',
  permission: string,
): DataAnswer {
  const messages: Record<DataRefusalCode, { en: string; ar: string }> = {
    SCOPE_NOT_PERMITTED: {
      en: `I cannot answer that: it needs the ${permission} permission, which your role does not hold.`,
      ar: `لا أستطيع الإجابة: ده يحتاج صلاحية ${permission}، ودورك مش معاه.`,
    },
    PERIOD_NOT_REPORTED: {
      en:
        'I cannot answer that for this period. The sales reports are per day, the employee report takes a date ' +
        'range, and no report is scoped to a single shift, so I will not add the figures up myself and give you a ' +
        'number that disagrees with the reports screen. Pick a day, or open the report itself.',
      ar:
        'مش هقدر أجاوب على الفترة دي. تقارير المبيعات يومية، وتقرير الموظفين بياخد مدى تواريخ، ومفيش تقرير مربوط ' +
        'بوردية واحدة، فمش هجمع الأرقام بنفسي وأطلعلك رقم يختلف عن شاشة التقارير. حدد يوم، أو افتح التقرير نفسه.',
    },
    SCOPE_AMBIGUOUS: {
      en: 'I need to know which branch: no branch is selected in this session.',
      ar: 'محتاج أعرف أنهي فرع: مفيش فرع محدد في الجلسة دي.',
    },
    PERIOD_AMBIGUOUS: {
      en: 'I need a period for that question.',
      ar: 'محتاج فترة للسؤال ده.',
    },
    METRIC_NOT_REPORTED: {
      en: 'No report computes that figure yet, so I will not guess it.',
      ar: 'مفيش تقرير بيحسب الرقم ده لحد الآن، فمش هخمنه.',
    },
  };

  return {
    kind: 'data',
    metric,
    answered: false,
    text: messages[code],
    period,
    scope,
    source: METRIC_SOURCE[metric],
    refusalCode: code,
  };
}

function formatMoney(piasters: number): string {
  const pounds = piasters / 100;
  return `${pounds.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EGP`;
}
