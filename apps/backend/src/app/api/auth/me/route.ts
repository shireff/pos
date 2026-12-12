import { NextRequest, NextResponse } from 'next/server';
import { getAuthContext } from '../../../../lib/auth';
import { resolvePrimaryBranch } from '../../../../lib/branch-context';
import { handleApiError } from '../../../../lib/errors';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const context = getAuthContext(request);
    const branch = await resolvePrimaryBranch(context.userId, context.companyId);

    return NextResponse.json({
      success: true,
      data: {
        userId: context.userId,
        companyId: context.companyId,
        branchRoles: context.branchRoles,
        // The branch this person works in: the shift, the sale and the purchase
        // order all need it, and the client cannot invent one.
        branchId: branch?.branchId ?? null,
        branchName: branch?.branchName ?? null,
      },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
