import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthContext } from '../../../../lib/auth';
import { SettingDisabledError, ValidationError, handleApiError } from '../../../../lib/errors';
import { assertSalesPermission } from '../../../../lib/sales-permissions';
import { settingsService } from '../../../../lib/settings';
import { saleOverrideRepository } from '../../../../lib/sale-override-records';

/**
 * Price and quantity overrides made on the sale screen.
 *
 * POST is refused outright with SETTING_DISABLED when the client's
 * `pos.saleOverride.enabled` setting is off, and every accepted override is
 * recorded with the acting cashier taken from the token — not from the body.
 */
const OverrideSchema = z.object({
  kind: z.enum(['price', 'quantity']),
  originalValue: z.number().finite(),
  newValue: z.number().finite(),
  orderId: z.string().min(1).optional(),
  lineId: z.string().min(1).optional(),
  branchId: z.string().min(1).optional(),
  reason: z.string().trim().max(500).optional(),
});

const SETTING_KEY = 'pos.saleOverride.enabled';

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const { companyId, userId } = getAuthContext(request);
    const body = await request.json();
    const parsed = OverrideSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }

    const branchId = parsed.data.branchId ?? null;
    const enabled = await settingsService.isEnabled(companyId, branchId, SETTING_KEY);
    if (!enabled) {
      throw new SettingDisabledError(SETTING_KEY);
    }

    const record = await saleOverrideRepository.append({
      companyId,
      branchId,
      orderId: parsed.data.orderId ?? null,
      lineId: parsed.data.lineId ?? null,
      cashierUserId: userId,
      kind: parsed.data.kind,
      originalValue: parsed.data.originalValue,
      newValue: parsed.data.newValue,
      reason: parsed.data.reason ?? null,
      deviceId: request.headers.get('x-device-id') ?? null,
    });

    return NextResponse.json({ success: true, data: { override: record } }, { status: 201 });
  } catch (error) {
    return handleApiError(error, request);
  }
}

/** The owner's view of what was overridden, newest first. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { companyId } = getAuthContext(request);
    await assertSalesPermission(request, 'audit.view');

    const overrides = await saleOverrideRepository.listForCompany(companyId);
    return NextResponse.json({ success: true, data: { overrides } }, { status: 200 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
