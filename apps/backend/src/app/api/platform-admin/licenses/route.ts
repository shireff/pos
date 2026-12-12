import { NextRequest, NextResponse } from 'next/server';
import { IssueLicenseSchema } from '@packages/shared-kernel';
import { handleApiError, ValidationError } from '../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../lib/rbac';
import { getLicenseDeps } from '../../../../lib/license-deps';
import { serializeLicense } from '../../../../lib/license-serializer';
import { describeLicenseDelivery } from '../../../../lib/license-delivery';

/**
 * GET /api/platform-admin/licenses — every license, newest first.
 * Optional filters: `status` (derived status, so `expired` works), `companyId`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);
    const deps = getLicenseDeps();

    const url = new URL(request.url);
    const status = url.searchParams.get('status') ?? undefined;
    const companyId = url.searchParams.get('companyId') ?? undefined;

    const licenses = await deps.listLicenses.execute({
      status: (status as never) ?? undefined,
      companyId: companyId ?? undefined,
    });
    const asOf = deps.clock.now();

    return NextResponse.json({
      success: true,
      data: {
        licenses: licenses.map((license) => ({
          ...serializeLicense(license, asOf),
          delivery: describeLicenseDelivery(license),
        })),
      },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}

/**
 * POST /api/platform-admin/licenses — issue a license directly as active.
 *
 * This is the "he creates it directly" path: no request, no approval step, active
 * from the moment it is written.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const { adminId } = await requirePlatformAdmin(request);
    const body: unknown = await request.json();
    const parsed = IssueLicenseSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }

    const deps = getLicenseDeps();
    const license = await deps.issueLicense.execute({
      companyId: parsed.data.companyId,
      licenseName: parsed.data.licenseName,
      issuedBy: adminId,
      validFrom: parsed.data.validFrom,
      validTo: parsed.data.validTo,
      pointsOfSaleLimit: parsed.data.pointsOfSaleLimit,
      allowMultiplePos: parsed.data.allowMultiplePos,
      notes: parsed.data.notes ?? null,
      licenseNumber: parsed.data.licenseNumber,
    });

    return NextResponse.json(
      { success: true, data: { license: serializeLicense(license, deps.clock.now()) } },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
