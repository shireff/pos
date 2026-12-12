import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../lib/auth';
import { handleApiError } from '../../../../../lib/errors';
import { getEInvoicingDeps } from '../../../../../lib/e-invoicing-deps';
import { toApiError } from '../../../../../lib/e-invoicing-http';
import { requireBranchId } from '../../../../../lib/e-invoicing-requests';

/**
 * The button every user gets: send whatever has not been sent.
 *
 * `alreadySent: true` is the answer when there was nothing to do, so the UI can
 * say so rather than implying a retry happened.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const branchId = requireBranchId(body.branchId);
    const result = await getEInvoicingDeps().sendUnsent.execute({ companyId, branchId });
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}
