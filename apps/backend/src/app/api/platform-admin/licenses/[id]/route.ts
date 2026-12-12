import { NextRequest, NextResponse } from 'next/server';
import { UpdateLicenseTermsSchema } from '@packages/shared-kernel';
import { handleApiError, NotFoundError, ValidationError } from '../../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../../lib/rbac';
import { getLicenseDeps } from '../../../../../lib/license-deps';
import { serializeLicense } from '../../../../../lib/license-serializer';
import { describeLicenseDelivery } from '../../../../../lib/license-delivery';

/** GET /api/platform-admin/licenses/:id — one license. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);
    const { id } = await context.params;
    const deps = getLicenseDeps();

    const license = await deps.licenses.findById(id);
    if (!license) throw new NotFoundError('license', id);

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

/**
 * PATCH /api/platform-admin/licenses/:id — change the POS limits or the validity
 * window. A revoked license is frozen.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { adminId } = await requirePlatformAdmin(request);
    const { id } = await context.params;
    const body: unknown = await request.json();
    const parsed = UpdateLicenseTermsSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }

    const deps = getLicenseDeps();
    const license = await deps.updateLicenseTerms.execute({
      licenseId: id,
      by: adminId,
      patch: {
        pointsOfSaleLimit: parsed.data.pointsOfSaleLimit,
        allowMultiplePos: parsed.data.allowMultiplePos,
        validFrom: parsed.data.validFrom,
        validTo: parsed.data.validTo,
        notes: parsed.data.notes,
      },
      reason: parsed.data.reason,
    });

    return NextResponse.json({
      success: true,
      data: { license: serializeLicense(license, deps.clock.now()) },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
