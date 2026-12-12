import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../../lib/auth';
import { assertAccountingPermission } from '../../../../../../lib/accounting-permissions';
import { getAccountingDeps } from '../../../../../../lib/accounting-deps';
import { handleAccountingError, readPeriod } from '../../accounting-http';

/**
 * دفتر الخزينة for one drawer, defaulting to the branch's cash account.
 *
 * This is the report that settles a shift: what the book says is in the drawer is
 * what the cashier counts against.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.view');
    const url = new URL(request.url);
    const period = readPeriod(url);
    const book = await getAccountingDeps().cashBook.execute({
      companyId: getCompanyId(request),
      from: period.from,
      to: period.to,
      accountId: url.searchParams.get('accountId'),
      branchId: url.searchParams.get('branchId'),
    });
    return NextResponse.json({ success: true, data: book });
  } catch (error) {
    return handleAccountingError(error, request);
  }
}
