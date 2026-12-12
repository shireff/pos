import { NextRequest, NextResponse } from 'next/server';
import { findSettingDefinition } from '@packages/domain-settings';
import { recordAuditEntry } from '../../../../../lib/audit-log';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import { getActorId, getCompanyId } from '../../../../../lib/auth';
import { assertTenantPermission } from '../../../../../lib/tenant-permissions';
import { MongoSettingsRepository } from '../../../../../lib/settings-repository';

const SETTING_KEY = 'tax.exemption.enabled';
const repo = new MongoSettingsRepository();

/**
 * GET /api/v1/settings/tax-exemption — whether this business may exempt products.
 *
 * Returns the resolved answer rather than the raw rows: the tenant needs to know
 * whether the switch is on for it, and whether the platform has allowed it at
 * all, so the screen can say "not enabled" or "waiting for the platform"
 * instead of showing a control that does nothing.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const resolved = await repo.read(SETTING_KEY, companyId);
    // The market travels with the switch because the picker cannot offer a list
    // without it, and a shop that has not chosen one must see nothing rather
    // than another country's schedule.
    const market = await repo.read('tenant.market', companyId);
    return NextResponse.json({
      success: true,
      data: { taxExemption: resolved, market: typeof market.value === 'string' ? market.value : '' },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

/**
 * PUT /api/v1/settings/tax-exemption — the owner turns the switch on or off.
 *
 * Owner-only, and it only writes the tenant layer. The platform grant is a
 * separate row the master console owns: a tenant cannot allow itself a feature,
 * and a tenant value written while the grant is absent resolves to off anyway.
 */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    await assertTenantPermission(request, 'settings.company.edit');

    const body = (await request.json()) as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean')
      throw new ValidationError('enabled must be true or false');

    const definition = findSettingDefinition(SETTING_KEY);
    if (!definition) throw new ValidationError('The tax-exemption setting is not declared');

    const companyId = getCompanyId(request);
    const before = await repo.read(SETTING_KEY, companyId);
    if (body.enabled === true && !before.platformGranted) {
      // Refused rather than silently stored: a stored "on" the platform has not
      // allowed would read as off everywhere and look like a broken switch.
      throw new ValidationError(
        'The platform has not allowed tax exemption for this business; ask the platform to enable it first',
      );
    }

    await repo.write({
      scope: 'company',
      scopeId: companyId,
      key: SETTING_KEY,
      value: body.enabled,
      actorUserId: getActorId(request),
    });
    const after = await repo.read(SETTING_KEY, companyId);

    await recordAuditEntry(request, {
      actionCode: 'tax.exemption_setting_changed',
      entityType: 'setting',
      entityId: SETTING_KEY,
      before: { enabled: before.value },
      after: { enabled: after.value },
    });

    return NextResponse.json({ success: true, data: { taxExemption: after } });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
