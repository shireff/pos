import { NextRequest, NextResponse } from 'next/server';
import { RequestLicenseSchema } from '@packages/shared-kernel';
import { getActorId, getCompanyId } from '../../../../lib/auth';
import { handleApiError, ValidationError } from '../../../../lib/errors';
import { getLicenseDeps } from '../../../../lib/license-deps';
import { serializeLicense } from '../../../../lib/license-serializer';
import { recordAuditEntry } from '../../../../lib/audit-log';

/**
 * POST /api/license/requests
 *
 * A tenant asking for a license, built from its own settings. The result is
 * `pending`: it unlocks nothing until the platform approves it. Status, license
 * number, POS limits and approval fields are set here from platform defaults and
 * have no place in the request body.
 *
 * Idempotent: a second request while one is already pending returns the pending
 * license with `created: false` instead of stacking duplicates.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const actorId = getActorId(request);

    const body: unknown = await request.json().catch(() => ({}));
    const parsed = RequestLicenseSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }

    const deps = getLicenseDeps();
    const { license, created } = await deps.requestLicense.execute({
      companyId,
      requestedBy: actorId,
      notes: parsed.data.notes ?? null,
    });

    if (created) {
      await recordAuditEntry(request, {
        actionCode: 'license.requested',
        entityType: 'license',
        entityId: license.id,
        before: { exists: false },
        after: { status: license.storedStatus, licenseNumber: license.licenseNumber },
      });
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          created,
          license: serializeLicense(license, deps.clock.now()),
        },
      },
      { status: created ? 201 : 200 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
