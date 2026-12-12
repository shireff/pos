import { NextRequest, NextResponse } from 'next/server';
import { UpdateReceiptSettingsSchema } from '@packages/shared-kernel';
import { recordAuditEntry } from '../../../../../lib/audit-log';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import { getActorId, getCompanyId } from '../../../../../lib/auth';
import { assertTenantPermission } from '../../../../../lib/tenant-permissions';
import { MongoReceiptSettingsStore, serializeReceiptSettings } from '../../../../../lib/receipt-settings-store';
import { triggerSettingsChangeBackup } from '../../../../../lib/backup/rolling-backup';

const store = new MongoReceiptSettingsStore();

/**
 * GET /api/v1/settings/receipt — the tenant's receipt font and size.
 *
 * Any signed-in user of the tenant may read this: the till needs it to print. The
 * read is always scoped to the caller's own tenant.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const settings = await store.load(getCompanyId(request));
    return NextResponse.json({ success: true, data: { receipt: serializeReceiptSettings(settings) } });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

/**
 * PUT /api/v1/settings/receipt — change the font and size.
 *
 * Owner-only (`settings.receipt.edit`): it changes how every till in this one
 * tenant prints, and nothing outside the tenant may change it. The write lands in
 * the tenant's own row, which is the row the master console reads.
 */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    await assertTenantPermission(request, 'settings.receipt.edit');

    const parsed = UpdateReceiptSettingsSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    }

    const companyId = getCompanyId(request);
    const before = await store.load(companyId);
    const after = await store.load(companyId);
    after.change(parsed.data.fontFamily, parsed.data.fontSize, getActorId(request));
    await store.save(after);

    await recordAuditEntry(request, {
      actionCode: 'settings.receipt_changed',
      entityType: 'receipt_settings',
      entityId: after.id,
      before: serializeReceiptSettings(before),
      after: serializeReceiptSettings(after),
    });

    // The shop's rolling backup is refreshed on every settings change, so the
    // file it would restore matches the settings it is running under.
    void triggerSettingsChangeBackup(companyId);

    return NextResponse.json({ success: true, data: { receipt: serializeReceiptSettings(after) } });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
