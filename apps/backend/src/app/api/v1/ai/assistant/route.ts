import { NextRequest, NextResponse } from 'next/server';
import { AiAssistantQuerySchema } from '../ai.schemas';
import { assertAiAssistantPermission } from '../../../../../lib/ai-permissions';
import { getAuthContext } from '../../../../../lib/auth';
import { getCompanyId } from '../../../../../lib/auth';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import { getReportsRepos } from '../../reports/reports.deps';
import {
  DailySalesSummaryReport,
  EmployeePerformanceReport,
  InventoryValuationReport,
} from '@packages/application-reports';
import {
  Assistant,
  DataQuestionService,
  createProductKnowledgeBase,
  type DataQuestionPorts,
} from '@packages/application-assistant-knowledge';

const knowledgeBase = createProductKnowledgeBase();

/**
 * Ports over the report services that already exist. The assistant calls these
 * and never aggregates anything itself, so a figure it reports is the same
 * figure the reports screen shows.
 */
function createDataPorts(): DataQuestionPorts {
  const repos = getReportsRepos();
  const dailySalesReport = new DailySalesSummaryReport(repos.dailySalesRollupRepo, repos.orderRepo);
  const employeeReport = new EmployeePerformanceReport(repos.employeePerformanceRepo);
  const valuationReport = new InventoryValuationReport(repos.inventoryValuationRepo);

  return {
    async dailySales(input) {
      const result = await dailySalesReport.execute(input);
      return {
        date: result.date,
        branchId: result.branchId,
        totalOrders: result.totalOrders,
        totalRevenuePiasters: result.totalRevenue,
        totalTaxPiasters: result.totalTax,
        totalDiscountPiasters: result.totalDiscount,
        topProducts: result.topProducts.map((product) => ({
          name: product.name,
          quantity: product.quantity,
          revenuePiasters: product.revenue,
        })),
      };
    },
    async employeePerformance(input) {
      const result = await employeeReport.execute(input);
      return {
        from: result.from,
        to: result.to,
        employees: result.employees.map((employee) => ({
          employeeId: employee.employeeId,
          ordersHandled: employee.ordersHandled,
          totalSalesPiasters: employee.totalSales,
          totalReturnsPiasters: employee.totalReturns,
          returnRate: employee.returnRate,
        })),
      };
    },
    async inventoryValuation(input) {
      const result = await valuationReport.execute(input);
      return {
        date: result.date,
        warehouseId: result.warehouseId,
        totalValuePiasters: result.totalPortfolioValue,
      };
    },
  };
}

/**
 * The in-app assistant.
 *
 * Two deterministic layers, no model: a data layer that answers figures from
 * the existing reports, and a product knowledge base that answers how the
 * software works. A question naming a metric or a period is read as a data
 * question and the response says which reading was taken; neither layer guesses.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    assertAiAssistantPermission(request);

    const body: unknown = await request.json();
    const parsed = AiAssistantQuerySchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }
    const data = parsed.data;
    const language = /[\u0600-\u06FF]/.test(data.question) ? 'ar' : 'en';

    const assistant = new Assistant(knowledgeBase, new DataQuestionService(createDataPorts()));
    const reply = await assistant.answer(data.question, {
      companyId: getCompanyId(request),
      branchId: data.branchId ?? null,
      permissions: getAuthContext(request).branchRoles ?? [],
      language,
    });

    return NextResponse.json({
      success: true,
      data: {
        id: crypto.randomUUID(),
        answer: reply.text,
        source: 'local',
        timestamp: new Date().toISOString(),
        layer: reply.layer,
        reading: reply.reading[language],
        matched: reply.data ? reply.data.answered : (reply.product?.matched ?? false),
        confidence: reply.data ? 1 : (reply.product?.confidence ?? 0),
        topic: reply.product?.topicId
          ? { id: reply.product.topicId, title: reply.product.topicTitle, area: reply.product.area }
          : null,
        reference: reply.data?.source ?? reply.product?.reference ?? null,
        period: reply.data?.period
          ? { kind: reply.data.period.kind, from: reply.data.period.from, to: reply.data.period.to }
          : null,
        scope: reply.data?.scope
          ? { level: reply.data.scope.level, branchId: reply.data.scope.branchId }
          : null,
        refusalCode: reply.data?.refusalCode ?? null,
        suggestions: reply.product?.suggestions ?? [],
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
