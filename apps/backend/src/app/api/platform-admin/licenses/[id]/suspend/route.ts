import { NextRequest, NextResponse } from 'next/server';
import { LicenseStateChangeSchema } from '@packages/shared-kernel';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../../../lib/rbac';
import { getLicenseDeps } from '../../../../../../lib/license-deps';
import { serializeLicense } from '../../../../../../lib/license-serializer';
import { describeLicenseDelivery } from '../../../../../../lib/license-delivery';

/** POST /api/platform-admin/licenses/:id/suspend — the license stops unlocking anything. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { adminId } = await requirePlatformAdmin(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const parsed = LicenseStateChangeSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }

    const deps = getLicenseDeps();
    const license = await deps.suspendLicense.execute({
      licenseId: id,
      by: adminId,
      reason: parsed.data.reason,
    });

    return NextResponse.json({
      success: true,
      data: {
        license: serializeLicense(license, deps.clock.now()),
        delivery: describeLicenseDelivery(license),
      },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
