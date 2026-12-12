import { NextRequest, NextResponse } from 'next/server';
import { requirePlatformAdmin } from '../../../../../../lib/rbac';
import { handleApiError } from '../../../../../../lib/errors';
import { getEInvoicingDeps } from '../../../../../../lib/e-invoicing-deps';
import { toApiError } from '../../../../../../lib/e-invoicing-http';

/**
 * Every branch of one client, with where each has got to in onboarding
 * (docs/Zatca.md §2).
 *
 * Onboarding is per branch, so this is the list that answers "which of this
 * client's branches cannot submit yet", rather than one flag for the tenant.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);
    const branches = await getEInvoicingDeps().listStatus.execute({ companyId: (await context.params).companyId });
    return NextResponse.json({ success: true, data: { branches } });
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}
