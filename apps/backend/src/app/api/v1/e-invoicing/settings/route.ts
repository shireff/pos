import { NextRequest, NextResponse } from 'next/server';
import { getActorId, getCompanyId } from '../../../../../lib/auth';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import { getEInvoicingDeps } from '../../../../../lib/e-invoicing-deps';
import { toApiError } from '../../../../../lib/e-invoicing-http';
import { requireBranchId, requireCompanyData } from '../../../../../lib/e-invoicing-requests';

/**
 * The tenant's own configuration for one branch (docs/Zatca.md §3).
 *
 * There is nowhere in this body to put `enabled`, `environment` or the onboarding
 * step: those are the platform's and the certificate's, and the use case refuses
 * a branch the platform has not enabled.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const branchId = requireBranchId(new URL(request.url).searchParams.get('branchId'));
    const settings = await getEInvoicingDeps().getSettings.execute({ companyId, branchId });
    return NextResponse.json({ success: true, data: { settings } });
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const body = (await request.json()) as Record<string, unknown>;
    const branchId = requireBranchId(body.branchId);
    const company = requireCompanyData(body);
    const settings = await getEInvoicingDeps().updateSettings.execute({
      companyId,
      branchId,
      ...company,
      actorId: getActorId(request),
    });
    return NextResponse.json({ success: true, data: { settings } });
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}
