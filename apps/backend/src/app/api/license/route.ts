import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../lib/auth';
import { handleApiError } from '../../../lib/errors';
import { getLicenseDeps } from '../../../lib/license-deps';
import { serializeLicense } from '../../../lib/license-serializer';

/**
 * GET /api/license
 *
 * The tenant's own license, the name every surface should show, and — when the
 * license is active — the signed offline snapshot a desktop or Android install
 * stores so it can keep selling with no network.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const deps = getLicenseDeps();
    const result = await deps.getCompanyLicense.execute({ companyId });
    const asOf = deps.clock.now();

    return NextResponse.json({
      success: true,
      data: {
        displayName: result.displayName,
        // Both inputs the client needs to resolve the name itself, so an offline
        // run reaches the same answer without asking the server again.
        companyName: (await deps.companies.getCompany(companyId))?.name ?? null,
        license: result.license ? serializeLicense(result.license, asOf) : null,
        offlineLicense: result.offlineLicense,
      },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
