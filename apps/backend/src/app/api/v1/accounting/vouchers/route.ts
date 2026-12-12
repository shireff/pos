import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../lib/auth';
import { assertAccountingPermission } from '../../../../../lib/accounting-permissions';
import { getAccountingDeps } from '../../../../../lib/accounting-deps';
import { handleAccountingError } from '../accounting-http';

/** The paper trail: newest first, optionally one branch and one kind. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.view');
    const url = new URL(request.url);
    const kindParam = url.searchParams.get('kind');
    const vouchers = await getAccountingDeps().listVouchers.execute({
      companyId: getCompanyId(request),
      filter: {
        branchId: url.searchParams.get('branchId') ?? undefined,
        kind: kindParam === 'receipt' || kindParam === 'payment' ? kindParam : undefined,
        from: url.searchParams.get('from') ?? undefined,
        to: url.searchParams.get('to') ?? undefined,
        limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined,
      },
    });
    return NextResponse.json({
      success: true,
      data: vouchers.map((voucher) => voucher.toProps()),
    });
  } catch (error) {
    return handleAccountingError(error, request);
  }
}
