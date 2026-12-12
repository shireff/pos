import { NextRequest, NextResponse } from 'next/server';
import { assertSalesPermission, getCompanyId } from '../../../../lib/sales-permissions';
import { handleApiError } from '../../../../lib/errors';
import { getSalesRepos } from '../sales/sales.deps';
import { serializeReturn } from '../sales/serialize';

/**
 * GET /api/v1/returns — the returns waiting for somebody to approve them.
 *
 * Taking a return and approving its refund are two different rights
 * (sales.return.create and sales.refund.approve), and a shop splits them on
 * purpose: the person at the counter should not be the person who releases the
 * money. Until this route existed the approver had no way to find the work. The
 * only way to see a return was to already know the order it came from, so a
 * pending refund was visible to the cashier who created it and to nobody else.
 *
 * The list is the company's, from the verified token, and it holds only what is
 * still pending: an approved or rejected return is history, and history is the
 * order's to show.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.refund.approve');

    const companyId = getCompanyId(request);
    const { returnRepo } = getSalesRepos();
    const pending = await returnRepo.findPendingApproval(companyId);

    return NextResponse.json({ success: true, data: pending.map(serializeReturn) });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
