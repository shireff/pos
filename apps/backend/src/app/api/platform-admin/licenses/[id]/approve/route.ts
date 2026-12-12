import { NextRequest, NextResponse } from 'next/server';
import { ApproveLicenseSchema } from '@packages/shared-kernel';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../../../lib/rbac';
import { getLicenseDeps } from '../../../../../../lib/license-deps';
import { serializeLicense } from '../../../../../../lib/license-serializer';
import { describeLicenseDelivery } from '../../../../../../lib/license-delivery';

/**
 * POST /api/platform-admin/licenses/:id/approve
 *
 * The master panel's approve action: pending (or suspended) becomes active, and
 * the approved `licenseName` becomes the tenant's display name everywhere.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { adminId } = await requirePlatformAdmin(request);
    const { id } = await context.params;

    const body: unknown = await request.json().catch(() => ({}));
    const parsed = ApproveLicenseSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }

    const deps = getLicenseDeps();
    const license = await deps.approveLicense.execute({
      licenseId: id,
      approvedBy: adminId,
      licenseName: parsed.data.licenseName,
      validFrom: parsed.data.validFrom,
      validTo: parsed.data.validTo,
      pointsOfSaleLimit: parsed.data.pointsOfSaleLimit,
      allowMultiplePos: parsed.data.allowMultiplePos,
      notes: parsed.data.notes,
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
