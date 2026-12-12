import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthContext } from '../../../../lib/auth';
import { ValidationError, handleApiError } from '../../../../lib/errors';
import { findSettingDefinition } from '@packages/domain-settings';
import { settingsService } from '../../../../lib/settings';

/**
 * The tenant's own settings.
 *
 * Reads come back resolved, with the layer that decided each value and whether
 * it is locked. A locked value is shown as locked so the owner's screen can
 * explain why the control is disabled — and a write to it is refused with
 * SETTING_LOCKED_BY_PLATFORM rather than accepted and ignored.
 *
 * This route never touches `setting_values` itself: it asks the settings
 * service, which is the one place the precedence lives.
 */
const PatchSchema = z.object({
  key: z.string().min(1),
  value: z.union([z.boolean(), z.string(), z.number()]),
  branchId: z.string().min(1).optional(),
});

/**
 * A resolved setting plus the metadata a screen needs to render it: the labels,
 * the type, and whether the platform has to grant it first. The definitions live
 * in one place, so the console does not keep a second copy of them.
 */
function withDefinition(setting: {
  key: string;
  value: unknown;
  source: string;
  blockedByPlatform: boolean;
}) {
  const definition = findSettingDefinition(setting.key);
  return {
    ...setting,
    label: definition?.labelEn ?? setting.key,
    labelAr: definition?.labelAr ?? setting.key,
    description: definition?.descriptionEn ?? '',
    type: definition?.type ?? 'boolean',
    platformGate: Boolean(definition?.platformGate),
  };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { companyId } = getAuthContext(request);
    const branchId = request.nextUrl.searchParams.get('branchId');
    const settings = (await settingsService.resolveAll(companyId, branchId)).map(withDefinition);
    return NextResponse.json({ success: true, data: { settings } }, { status: 200 });
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    const { companyId, userId } = getAuthContext(request);
    const body = await request.json();
    const parsed = PatchSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }

    const resolved = await settingsService.setTenant({
      companyId,
      branchId: parsed.data.branchId ?? null,
      key: parsed.data.key,
      value: parsed.data.value,
      actorId: userId,
    });

    return NextResponse.json({ success: true, data: { setting: resolved } }, { status: 200 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
