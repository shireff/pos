import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../../lib/auth';
import {
  assertAccountingPermission,
  getAccountingActorId,
} from '../../../../../../lib/accounting-permissions';
import { getAccountingDeps } from '../../../../../../lib/accounting-deps';
import { handleAccountingError } from '../../accounting-http';
import { ValidationError } from '../../../../../../lib/errors';
import { SeedChartSchema } from '../../accounting.schemas';

/**
 * Sets up the chart a new shop starts from, plus its branch's drawer.
 *
 * Idempotent: running it again adds only what is missing, so the button that
 * offers it can be pressed twice without making a second chart.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.chart.manage');
    const body: unknown = await request.json().catch(() => ({}));
    const parsed = SeedChartSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const result = await getAccountingDeps().seedChart.execute({
      companyId: getCompanyId(request),
      branchId: parsed.data.branchId,
      branchName: parsed.data.branchName ?? null,
      actorUserId: getAccountingActorId(request),
    });
    return NextResponse.json(
      {
        success: true,
        data: {
          createdAccounts: result.createdAccounts,
          createdCategories: result.createdCategories,
          cashAccount: result.cashAccount.toProps(),
          accounts: result.chart.accounts.map((account) => account.toProps()),
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return handleAccountingError(error, request);
  }
}
