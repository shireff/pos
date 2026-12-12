import { NextRequest, NextResponse } from 'next/server';
import { requirePlatformAdmin } from '../../../../../../../../lib/rbac';
import { handleApiError, ValidationError } from '../../../../../../../../lib/errors';
import { getEInvoicingDeps } from '../../../../../../../../lib/e-invoicing-deps';
import { toApiError } from '../../../../../../../../lib/e-invoicing-http';
import { requireBranch, requireSeller } from '../../../../../../../../lib/e-invoicing-requests';

/**
 * The master panel's switch for one branch (docs/Zatca.md §2).
 *
 * Platform-admin only: the integration carries a cost the platform carries, so a
 * tenant can read this and never set it.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string; branchId: string }> },
): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);
    // Next 15 hands the route params as a promise.
    const { companyId, branchId } = await context.params;
    const settings = await getEInvoicingDeps().getSettings.execute({ companyId, branchId });
    return NextResponse.json({ success: true, data: { settings } });
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ companyId: string; branchId: string }> },
): Promise<NextResponse> {
  try {
    const { adminId } = await requirePlatformAdmin(request);
    const body = (await request.json()) as {
      enabled?: unknown;
      environment?: unknown;
      branchName?: unknown;
      seller?: unknown;
    };
    if (typeof body.enabled !== 'boolean') throw new ValidationError('enabled must be true or false.');
    const { companyId, branchId } = await context.params;
    const settings = await getEInvoicingDeps().enableForBranch.execute({
      companyId,
      branchId,
      enabled: body.enabled,
      environment: body.environment as never,
      actorId: adminId,
      branchName: requireBranch(body.branchName),
      seller: requireSeller(body.seller),
    });
    return NextResponse.json({ success: true, data: { settings } });
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}
