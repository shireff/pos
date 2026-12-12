import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  ClientNotFoundError,
  ClientWithoutLicenseError,
  InvalidPosLimitsError,
} from '@packages/application-platform-admin';
import {
  DomainError,
  NotFoundError,
  ValidationError,
  handleApiError,
} from '../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../lib/platform-admin-actor';
import { getClient, setClientPosLimits } from '../../../../../../lib/platform-admin-services';

/**
 * How many points of sale a client may run.
 *
 * `allowedPosTerminals` is the ceiling; `allowMultiplePos` is whether more than
 * one terminal may run at all. Both live on the client's licence — the same
 * value `POST /api/devices/register` enforces — so there is one answer, not
 * two.
 */
const PosLimitsSchema = z.object({
  allowedPosTerminals: z.number().int().min(1),
  allowMultiplePos: z.boolean(),
  reason: z.string().trim().min(1, 'Reason is mandatory'),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    await requirePlatformAdminActor(request);
    const client = await getClient.execute(companyId);
    return NextResponse.json(
      { success: true, data: { posTerminals: client.posTerminals } },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ClientNotFoundError) {
      return handleApiError(new NotFoundError('client', companyId), request);
    }
    return handleApiError(error, request);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    const { adminId } = await requirePlatformAdminActor(request);

    const body = await request.json();
    const parsed = PosLimitsSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }

    const result = await setClientPosLimits.execute({
      adminId,
      companyId,
      allowedPosTerminals: parsed.data.allowedPosTerminals,
      allowMultiplePos: parsed.data.allowMultiplePos,
      reason: parsed.data.reason,
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          posTerminals: result.client.posTerminals,
          changed: result.changed,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ClientNotFoundError) {
      return handleApiError(new NotFoundError('client', companyId), request);
    }
    if (error instanceof ClientWithoutLicenseError) {
      return handleApiError(
        new DomainError(
          'CLIENT_WITHOUT_LICENSE',
          'This client has no licence in force, so it has no point-of-sale limit to set',
          409,
        ),
        request,
      );
    }
    if (error instanceof InvalidPosLimitsError) {
      return handleApiError(new ValidationError(error.message), request);
    }
    return handleApiError(error, request);
  }
}
