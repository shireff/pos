import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../../lib/auth';
import { assertAccountingPermission } from '../../../../../../lib/accounting-permissions';
import { getAccountingDeps } from '../../../../../../lib/accounting-deps';
import { handleAccountingError, readPeriod } from '../../accounting-http';

/** ميزان المراجعة for a period, with its own balance check in the answer. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.view');
    const url = new URL(request.url);
    const period = readPeriod(url);
    const report = await getAccountingDeps().trialBalance.execute({
      companyId: getCompanyId(request),
      from: period.from,
      to: period.to,
      branchId: url.searchParams.get('branchId') ?? undefined,
    });
    return NextResponse.json({ success: true, data: report });
  } catch (error) {
    return handleAccountingError(error, request);
  }
}
