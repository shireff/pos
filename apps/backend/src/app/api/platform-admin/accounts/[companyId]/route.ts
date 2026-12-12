import { NextRequest, NextResponse } from 'next/server';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../../lib/rbac';
import { getMongoDb } from '../../../../../lib/cloud-db';
import { MongoLicenseRepository } from '../../../../../lib/license-repository';
import { serializeLicense } from '../../../../../lib/license-serializer';
import { resolveTenantDisplayName } from '@packages/domain-billing';
import { tenantLink } from '../../../../../lib/tenant';
import {
  MongoReceiptSettingsStore,
  serializeReceiptSettings,
} from '../../../../../lib/receipt-settings-store';

const receiptSettingsStore = new MongoReceiptSettingsStore();

/**
 * GET /api/platform-admin/accounts/[companyId] — one client, read live.
 *
 * Everything here comes from the tenant's own rows, including the receipt font and
 * size. That is the whole answer to "an Owner's change must show up in the master
 * immediately": the master does not hold a copy, so there is nothing to
 * synchronise and nothing to go stale. A change made a second ago is in this
 * response; a change made a year ago is not remembered anywhere else.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);
    const { companyId } = await context.params;

    if (!companyId?.trim()) {
      throw new ValidationError('companyId is required');
    }

    const db = await getMongoDb();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const company = await db.collection<any>('companies').findOne({ _id: companyId });

    if (!company) {
      throw new ValidationError(`Company with ID "${companyId}" not found`);
    }

    const sub = await db.collection<any>('subscriptions').findOne({ company_id: companyId });
    const now = new Date();
    const licenses = new MongoLicenseRepository();
    const license = await licenses.findActiveByCompany(companyId);

    const slug = String(company.slug ?? '');
    // Read from the tenant's own row on every request: an Owner's change is in
    // this response by construction, with no copy to synchronise.
    const receipt = await receiptSettingsStore.load(companyId);

    return NextResponse.json(
      {
        success: true,
        data: {
          account: {
            companyId: String(company._id),
            slug,
            link: slug ? tenantLink(slug) : null,
            name: company.name,
            displayName: resolveTenantDisplayName({ companyName: company.name, license }, now),
            license: license ? serializeLicense(license, now) : null,
            businessType: company.business_type || 'retail',
            receiptSettings: serializeReceiptSettings(receipt),
            subscription: {
              status: sub?.status === 'trial' ? 'trialing' : sub?.status ?? 'trialing',
              planId: sub?.plan_id ?? null,
              trialEndsAt:
                sub?.trial_ends_at instanceof Date
                  ? sub.trial_ends_at.toISOString()
                  : new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
            },
            createdAt:
              company.created_at instanceof Date
                ? company.created_at.toISOString()
                : new Date().toISOString(),
          },
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
