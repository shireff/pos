import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../lib/auth';
import { handleApiError } from '../../../../../lib/errors';
import { getEInvoicingDeps } from '../../../../../lib/e-invoicing-deps';
import { toApiError } from '../../../../../lib/e-invoicing-http';
import { requireBranchId } from '../../../../../lib/e-invoicing-requests';
import { complianceCheckSummary } from '@packages/application-e-invoicing';

/**
 * The compliance invoice (docs/Zatca.md §7).
 *
 * One call does the whole thing: build the simplified invoice the sale path would
 * build, run the six checks locally, and only then send it, recording both sides.
 * A caller cannot ask for the send without the checks, because they are the same
 * call.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const branchId = requireBranchId(body.branchId);
    const result = await getEInvoicingDeps().runComplianceInvoice.execute({ companyId, branchId });
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}

/** The six checks and where each one comes from, for the screen to explain itself. */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ success: true, data: { checks: complianceCheckSummary() } });
}
