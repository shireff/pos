import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../lib/rbac';
import { getMongoDb } from '../../../../lib/cloud-db';
import { MongoLicenseRepository } from '../../../../lib/license-repository';
import { serializeLicense } from '../../../../lib/license-serializer';
import { resolveTenantDisplayName } from '@packages/domain-billing';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);
    const db = await getMongoDb();
    const companies = await db
      .collection<any>('companies')
      .find({ is_deleted: { $ne: true } })
      .toArray();

    const licenses = new MongoLicenseRepository();
    const now = new Date();

    const accounts = await Promise.all(
      companies.map(async (company) => {
        const [sub, license] = await Promise.all([
          db.collection<any>('subscriptions').findOne({ company_id: company._id }),
          licenses.findActiveByCompany(company._id.toString()),
        ]);
        return {
          companyId: company._id.toString(),
          name: company.name,
          // The name to show: the license's name once it is active, the company's
          // own name before that. Resolved in one place for every surface.
          displayName: resolveTenantDisplayName({ companyName: company.name, license }, now),
          license: license ? serializeLicense(license, now) : null,
          businessType: company.business_type || 'retail',
          subscription: {
            status: sub?.status === 'trial' ? 'trialing' : sub?.status || 'trialing',
            planId: sub?.plan_id || null,
            trialEndsAt:
              sub?.trial_ends_at?.toISOString() ||
              new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
          },
          createdAt: company.created_at?.toISOString() || new Date().toISOString(),
        };
      }),
    );

    return NextResponse.json({
      success: true,
      data: {
        accounts,
      },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
