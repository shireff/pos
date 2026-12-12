import { describe, it, expect, vi } from 'vitest';
import { DataQuestionService } from '../data/data-questions';
import { parseDataIntent, resolvePeriod } from '../data/intent';
import { Assistant } from '../assistant';
import { createProductKnowledgeBase } from '../product-knowledge';
import type { DataQuestionPorts } from '../data/intent';

const NOW = new Date('2026-12-12T09:30:00.000Z'); // a Saturday

const FULL_PERMISSIONS = [
  'ai.assistant',
  'reports.view.sales',
  'reports.view.inventory',
  'reports.view.employees',
  'reports.all_branches',
];

function createPorts() {
  const dailySales = vi.fn(async (input: { date: string; to?: string }) => ({
    date: input.to ?? input.date,
    from: input.date,
    to: input.to ?? input.date,
    branchId: 'branch-1',
    totalOrders: 37,
    totalRevenuePiasters: 420000,
    totalTaxPiasters: 42000,
    totalDiscountPiasters: 12000,
    topProducts: [{ name: 'cotton shirt', quantity: 4, revenuePiasters: 90000 }],
    paymentMethodSplit: { cash: 300000, card: 120000 },
  }));
  const employeePerformance = vi.fn(async () => ({
    from: '2026-12-12',
    to: '2026-12-12',
    employees: [
      { employeeId: 'cashier-1', ordersHandled: 20, totalSalesPiasters: 200000, totalReturnsPiasters: 15000, returnRate: 0.07 },
      { employeeId: 'cashier-2', ordersHandled: 17, totalSalesPiasters: 220000, totalReturnsPiasters: 0, returnRate: 0 },
    ],
  }));
  const inventoryValuation = vi.fn(async () => ({
    date: '2026-12-12',
    warehouseId: 'all',
    totalValuePiasters: 1500000,
  }));

  const shiftSummary = vi.fn(async () => ({
    shiftSessionId: 'shift-1',
    shiftNumber: 1,
    status: 'closed' as const,
    openedAt: '2026-12-12T06:00:00.000Z',
    totalOrders: 37,
    totalRevenuePiasters: 420000,
    paymentMethodSplit: { cash: 300000, card: 120000 },
    returnsCount: 2,
    returnsTotalPiasters: 15000,
    openingFloatPiasters: 50000,
    expectedCashPiasters: 350000,
    countedCashPiasters: 345000,
    variancePiasters: -5000,
  }));

  const ports: DataQuestionPorts = { dailySales, employeePerformance, inventoryValuation, shiftSummary };
  return { ports, dailySales, employeePerformance, inventoryValuation, shiftSummary };
}

function context(overrides: Partial<Parameters<DataQuestionService['answer']>[1]> = {}) {
  return {
    companyId: 'company-1',
    branchId: 'branch-1',
    permissions: FULL_PERMISSIONS,
    language: 'en' as const,
    now: NOW,
    ...overrides,
  };
}

describe('data questions: metrics and periods', () => {
  it('answers the owner’s example question from the daily sales report', async () => {
    const { ports, dailySales } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('how much did I sell today', context());

    expect(answer?.answered).toBe(true);
    expect(dailySales).toHaveBeenCalledWith({
      companyId: 'company-1',
      branchId: 'branch-1',
      date: '2026-12-12',
      to: '2026-12-12',
    });
    expect(answer?.text.en).toContain('4,200.00 EGP');
    expect(answer?.text.en).toContain('37 orders');
    expect(answer?.text.en).toContain('Period: today (2026-12-12)');
    expect(answer?.text.en).toContain('Scope: branch branch-1');
    expect(answer?.text.en).toContain('Source: Reports.md §2.1');
  });

  it('bounds yesterday correctly', async () => {
    const { ports, dailySales } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('what were my sales yesterday', context());

    expect(dailySales).toHaveBeenCalledWith({
      companyId: 'company-1',
      branchId: 'branch-1',
      date: '2026-12-11',
      to: '2026-12-11',
    });
    expect(answer?.text.en).toContain('Period: yesterday');
  });

  it('honours a named date', async () => {
    const { ports, dailySales } = createPorts();
    const service = new DataQuestionService(ports);

    await service.answer('sales on 2026-11-30', context());

    expect(dailySales).toHaveBeenCalledWith({
      companyId: 'company-1',
      branchId: 'branch-1',
      date: '2026-11-30',
      to: '2026-11-30',
    });
  });

  it.each([
    ['how many sales today', 'transaction_count'],
    ['average basket today', 'average_basket'],
    ['how much tax did I collect today', 'tax_total'],
    ['total discounts today', 'discount_total'],
    ['top selling products today', 'top_products'],
    ['how much did I sell yesterday', 'sales_total'],
    ['قيمة المخزون اليوم', 'inventory_valuation'],
    ['مبيعات النهاردة كام', 'sales_total'],
  ])('reads "%s" as %s', async (question, metric) => {
    const intent = parseDataIntent(question, NOW);

    expect(intent?.metric).toBe(metric);
  });

  it('reads the same intent and the same bounds in Arabic and English', async () => {
    const english = parseDataIntent('how much did I sell today', NOW);
    const arabic = parseDataIntent('مبيعات النهاردة كام', NOW);

    expect(arabic?.metric).toBe(english?.metric);
    expect(arabic?.period.from).toBe(english?.period.from);
    expect(arabic?.period.to).toBe(english?.period.to);
    expect(arabic?.period.kind).toBe('today');
  });

  it('reads the employee performance report for returns over a range', async () => {
    const { ports, employeePerformance } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('what returns happened in the last 7 days', context());

    expect(employeePerformance).toHaveBeenCalledWith({
      companyId: 'company-1',
      branchId: 'branch-1',
      from: '2026-12-06',
      to: '2026-12-12',
    });
    expect(answer?.text.en).toContain('150.00 EGP');
    expect(answer?.text.en).toContain('Reports.md §2.7');
  });

  it('reads the valuation report for stock value', async () => {
    const { ports, inventoryValuation } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('what is the value of my inventory today', context());

    expect(inventoryValuation).toHaveBeenCalledWith({ companyId: 'company-1', warehouseId: 'all', date: '2026-12-12' });
    expect(answer?.text.en).toContain('15,000.00 EGP');
  });
});

describe('shift-scoped questions', () => {
  it('answers "this shift" from the shift report and states the shift', async () => {
    const { ports, shiftSummary } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('how much did I sell this shift', context());

    expect(answer?.answered).toBe(true);
    expect(shiftSummary).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-1', branchId: 'branch-1', shiftRef: { kind: 'current' } }),
    );
    expect(answer?.text.en).toContain('4,200.00 EGP');
    expect(answer?.text.en).toContain('Shift: shift-1 (#1) (closed)');
  });

  it('resolves a named shift number', async () => {
    const { ports, shiftSummary } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('sales for shift 3', context());

    expect(shiftSummary).toHaveBeenCalledWith(
      expect.objectContaining({ shiftRef: { kind: 'number', shiftNumber: 3 } }),
    );
    expect(answer?.answered).toBe(true);
  });

  it('reads the Arabic "الوردية رقم كام" as a shift sales question', async () => {
    const { ports, shiftSummary } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('الوردية رقم كام', context({ language: 'ar' }));

    expect(answer?.metric).toBe('shift_sales');
    expect(shiftSummary).toHaveBeenCalled();
    expect(answer?.text.ar).toContain('4,200.00 EGP');
  });

  it('answers cashier variance from the drawer reconciliation', async () => {
    const { ports } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('what is the cashier variance in this shift', context());

    expect(answer?.answered).toBe(true);
    expect(answer?.text.en).toContain('short by 50.00 EGP');
  });

  it('answers the drawer count with float, expected and counted', async () => {
    const { ports } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('how much cash is in the drawer', context());

    expect(answer?.answered).toBe(true);
    expect(answer?.text.en).toContain('opened with 500.00 EGP');
    expect(answer?.text.en).toContain('3,450.00 EGP');
  });

  it('refuses rather than guessing which shift when none can be resolved', async () => {
    const { ports } = createPorts();
    const service = new DataQuestionService({
      ...ports,
      shiftSummary: async () => null,
    });

    const answer = await service.answer('what is the cashier variance in this shift', context());

    expect(answer?.answered).toBe(false);
    expect(answer?.refusalCode).toBe('SHIFT_NOT_RESOLVED');
    expect(answer?.text.en).toContain('could not resolve that shift');
  });
});

describe('payment split', () => {
  it('reads the tender split from the daily sales report', async () => {
    const { ports } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('how did customers pay today', context());

    expect(answer?.answered).toBe(true);
    expect(answer?.text.en).toContain('cash: 3,000.00 EGP');
    expect(answer?.text.en).toContain('card: 1,200.00 EGP');
    expect(answer?.text.en).toContain('tender rows');
  });
});

describe('data questions: honest limits', () => {
  it('states the assumed period instead of assuming silently', async () => {
    const { ports } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('how much did I sell', context());

    expect(answer?.answered).toBe(true);
    expect(answer?.assumption?.en).toContain('today is assumed');
    expect(answer?.text.en).toContain('today is assumed');
  });

  it('answers a week of sales from the report range and states the range', async () => {
    const { ports, dailySales } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('how much did I sell this week', context());

    expect(answer?.answered).toBe(true);
    expect(dailySales).toHaveBeenCalledWith({
      companyId: 'company-1',
      branchId: 'branch-1',
      date: '2026-12-07',
      to: '2026-12-12',
    });
    expect(answer?.text.en).toContain('Period: this week (2026-12-07 to 2026-12-12)');
    expect(answer?.text.en).toContain('for 2026-12-07 to 2026-12-12');
  });

  it('answers the Arabic month-to-date question with the month bounds', async () => {
    const { ports, dailySales } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('مبيعت من أول الشهر كام', context({ language: 'ar' }));

    expect(answer?.answered).toBe(true);
    expect(dailySales).toHaveBeenCalledWith({
      companyId: 'company-1',
      branchId: 'branch-1',
      date: '2026-12-01',
      to: '2026-12-12',
    });
    expect(answer?.text.ar).toContain('2026-12-01');
  });

  it('refuses a range for a snapshot metric, because a snapshot has no range', async () => {
    const { ports, inventoryValuation } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('what is the value of my inventory this week', context());

    expect(answer?.answered).toBe(false);
    expect(answer?.refusalCode).toBe('PERIOD_NOT_REPORTED');
    expect(answer?.text.en).toContain('will not add the figures up myself');
    expect(inventoryValuation).not.toHaveBeenCalled();
  });

  it('refuses company totals to a cashier without the all-branches permission', async () => {
    const { ports, dailySales } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer(
      'total sales for all branches today',
      context({ permissions: ['ai.assistant', 'reports.view.sales'] }),
    );

    expect(answer?.answered).toBe(false);
    expect(answer?.refusalCode).toBe('SCOPE_NOT_PERMITTED');
    expect(answer?.text.en).toContain('reports.all_branches');
    expect(dailySales).not.toHaveBeenCalled();
  });

  it('refuses a metric the role may not see at all', async () => {
    const { ports } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer(
      'what is the value of my inventory today',
      context({ permissions: ['ai.assistant', 'reports.view.sales'] }),
    );

    expect(answer?.refusalCode).toBe('SCOPE_NOT_PERMITTED');
    expect(answer?.text.en).toContain('reports.view.inventory');
  });

  it('asks which branch when the session has none', async () => {
    const { ports } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('how much did I sell today', context({ branchId: null }));

    expect(answer?.refusalCode).toBe('SCOPE_AMBIGUOUS');
  });

  it('says a figure is not reported instead of answering a neighbour', async () => {
    const { ports, dailySales } = createPorts();
    const service = new DataQuestionService(ports);

    const answer = await service.answer('what is the profit per product today', context());

    expect(answer?.answered).toBe(false);
    expect(answer?.refusalCode).toBe('METRIC_NOT_REPORTED');
    expect(answer?.text.en).toContain('profit per product');
    expect(dailySales).not.toHaveBeenCalled();
  });

  it('returns null for a question that is not about data at all', async () => {
    const { ports } = createPorts();
    const service = new DataQuestionService(ports);

    expect(await service.answer('how do I take a return', context())).toBeNull();
  });
});

describe('assistant routing between the two layers', () => {
  const knowledgeBase = createProductKnowledgeBase();

  it('prefers the data reading when the question names a metric and says so', async () => {
    const { ports } = createPorts();
    const assistant = new Assistant(knowledgeBase, new DataQuestionService(ports));

    const reply = await assistant.answer('how much did I sell today', context());

    expect(reply.layer).toBe('data');
    expect(reply.reading.en).toContain('Read as a data question');
    expect(reply.text).toContain('4,200.00 EGP');
  });

  it('answers a product question from the knowledge base', async () => {
    const { ports, dailySales } = createPorts();
    const assistant = new Assistant(knowledgeBase, new DataQuestionService(ports));

    const reply = await assistant.answer('how do I take a return', context());

    expect(reply.layer).toBe('product');
    expect(reply.product?.topicId).toBe('returns.take-return');
    expect(dailySales).not.toHaveBeenCalled();
  });

  it('answers the Arabic data question in Arabic with the same figure', async () => {
    const { ports } = createPorts();
    const assistant = new Assistant(knowledgeBase, new DataQuestionService(ports));

    const reply = await assistant.answer('مبيعات النهاردة كام', context({ language: 'ar' }));

    expect(reply.layer).toBe('data');
    expect(reply.text).toContain('4,200.00 EGP');
    expect(reply.text).toContain('الفترة: اليوم (2026-12-12)');
  });
});

describe('period resolution', () => {
  it('resolves the start of this week to Monday', () => {
    const period = resolvePeriod('sales this week', NOW);

    expect(period.kind).toBe('this_week');
    expect(period.from).toBe('2026-12-07');
    expect(period.to).toBe('2026-12-12');
    expect(period.singleDay).toBe(false);
  });

  it('resolves the start of this month to the first day', () => {
    expect(resolvePeriod('sales this month', NOW).from).toBe('2026-12-01');
  });
});
