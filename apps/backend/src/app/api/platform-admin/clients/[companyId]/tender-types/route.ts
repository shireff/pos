import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { TENDER_TYPES } from '@packages/domain-sales';
import { DomainError, NotFoundError, ValidationError, handleApiError } from '../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../lib/platform-admin-actor';
import {
  CompanyNotFoundError,
  InvalidTenderTypesError,
  readEnabledTenderTypes,
  setEnabledTenderTypes,
} from './tender-types';

/**
 * The payment methods a client may offer at the till.
 *
 * The platform decides this per client; the shop cannot widen it for itself. The
 * list is stored on the company document and published to the client's machine,
 * so the till shows exactly these methods and no others.
 *
 * It is a list of methods, not a payment integration: every method here is a
 * tender the sale records as the way it was paid, with no provider call and no
 * verification behind it.
 */
const PatchSchema = z.object({
  tenderTypes: z
    .array(z.enum(TENDER_TYPES as unknown as [string, ...string[]]))
    .min(1, 'A shop needs at least one way to be paid'),
  reason: z.string().trim().min(1, 'Reason is mandatory'),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    await requirePlatformAdminActor(request);
    const tenderTypes = await readEnabledTenderTypes(companyId);
    return NextResponse.json(
      { success: true, data: { tenderTypes, catalogue: TENDER_TYPES } },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof CompanyNotFoundError) {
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
    const parsed = PatchSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }

    const result = await setEnabledTenderTypes({
      companyId,
      adminId,
      tenderTypes: parsed.data.tenderTypes,
      reason: parsed.data.reason,
    });

    return NextResponse.json(
      { success: true, data: { tenderTypes: result.tenderTypes, changed: result.changed } },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof CompanyNotFoundError) {
      return handleApiError(new NotFoundError('client', companyId), request);
    }
    if (error instanceof InvalidTenderTypesError) {
      return handleApiError(new DomainError('INVALID_TENDER_TYPES', error.message, 400), request);
    }
    return handleApiError(error, request);
  }
}
