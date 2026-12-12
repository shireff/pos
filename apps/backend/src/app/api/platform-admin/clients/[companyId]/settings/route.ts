import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PlatformAdminAction } from '@packages/domain-platform-admin';
import { ValidationError, handleApiError } from '../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../lib/platform-admin-actor';
import { platformAdminActionRepository } from '../../../../../../lib/platform-admin-audit';
import { findSettingDefinition } from '@packages/domain-settings';
import { HybridLogicalClock } from '@packages/shared-kernel';
import { getMongoDb } from '../../../../../../lib/cloud-db';
import { appendFieldLevelSyncEvent } from '../../../../../../lib/sync-outbox';
import { settingsService } from '../../../../../../lib/settings';

/**
 * A client's settings, as the master panel sees them.
 *
 * GET returns every setting resolved for the client, with the layer that decided
 * it and whether a closed gate is blocking a value the tenant has stored.
 *
 * PATCH writes the platform layer. For a gated setting that is a **grant or a
 * revoke for this one client**, not a value: allowing ZATCA for a client does
 * not turn it on for them, it lets their owner turn it on. For an ungated
 * setting it sets the value the platform wants.
 */
const PatchSchema = z.object({
  key: z.string().min(1),
  value: z.union([z.boolean(), z.string(), z.number()]),
  reason: z.string().trim().min(1, 'Reason is mandatory'),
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

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    await requirePlatformAdminActor(request);
    const settings = (await settingsService.resolveAll(companyId, null)).map(withDefinition);
    return NextResponse.json({ success: true, data: { settings } }, { status: 200 });
  } catch (error) {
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

    const before = await settingsService.resolveOne(companyId, null, parsed.data.key);

    const resolved = await settingsService.setPlatform({
      companyId,
      key: parsed.data.key,
      value: parsed.data.value,
      adminId,
    });

    await platformAdminActionRepository.record(
      PlatformAdminAction.record({
        platformAdminId: adminId,
        targetCompanyId: companyId,
        actionCode: 'setting_changed',
        reason: parsed.data.reason,
        beforeJson: JSON.stringify({
          value: before.value,
          source: before.source,
          blockedByPlatform: before.blockedByPlatform,
        }),
        afterJson: JSON.stringify({
          value: resolved.value,
          source: resolved.source,
          blockedByPlatform: resolved.blockedByPlatform,
        }),
      }),
    );

    // The till keeps its own copy of the shop's settings, so a value the master
    // panel changes has to travel to it the same way every other field change
    // does: one event on the company's outbox, which the client's inbox applies
    // when its transport delivers it. Without this a cashier's screen kept the
    // old value until someone reloaded it.
    const db = await getMongoDb();
    await appendFieldLevelSyncEvent({
      db,
      companyId,
      entityType: 'settings',
      entityId: parsed.data.key,
      eventType: 'SettingChanged',
      fields: { value: resolved.value, source: resolved.source },
      hlc: HybridLogicalClock.generateInitial('server').advance(),
    });

    return NextResponse.json({ success: true, data: { setting: resolved } }, { status: 200 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
