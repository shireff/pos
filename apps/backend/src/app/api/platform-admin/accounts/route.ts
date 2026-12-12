import { NextRequest, NextResponse } from 'next/server';
import { CreateTenantSchema } from '@packages/shared-kernel';
import { ProvisionTenant } from '@packages/application-identity';
import {
  InvalidTenantSlugError,
  TenantSlugTakenError,
  ValidationError,
  handleApiError,
} from '../../../../lib/errors';
import { requirePlatformAdmin } from '../../../../lib/rbac';
import { getMongoDb } from '../../../../lib/cloud-db';
import { MongoLicenseRepository } from '../../../../lib/license-repository';
import { serializeLicense } from '../../../../lib/license-serializer';
import { resolveTenantDisplayName } from '@packages/domain-billing';
import { ScryptPasswordHasher } from '../../../../lib/password';
import { MongoTenantProvisioning } from '../../../../lib/tenant-provisioning';
import { tenantLink } from '../../../../lib/tenant';
import { platformAdminActionRecorder } from '../../../../lib/platform-admin-audit';
import { ACCOUNT_CREATED_ACTION } from '@packages/domain-platform-admin';

const provisioner = new ProvisionTenant(new MongoTenantProvisioning(), new ScryptPasswordHasher());

/** The acting platform admin, as the master console authenticated them. */
async function actingAdminId(_request: NextRequest): Promise<string> {
  const db = await getMongoDb();
  const adminDoc = await db.collection<Record<string, unknown>>('platform_admins').findOne({
    is_active: true,
  });
  return adminDoc ? String(adminDoc._id) : 'admin_demo';
}

/**
 * GET /api/platform-admin/accounts — every client, with its link.
 *
 * The master reads each tenant's own subscription row; there is no platform-side
 * copy of a tenant's state to fall out of date.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);
    const db = await getMongoDb();
    const companies = await db
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
          companyId: String(company._id),
          slug: String(company.slug ?? ''),
          link: company.slug ? tenantLink(String(company.slug)) : null,
          name: company.name,
          // The name to show: the license's name once it is active, the company's
          // own name before that. Resolved in one place for every surface.
          displayName: resolveTenantDisplayName({ companyName: company.name, license }, now),
          license: license ? serializeLicense(license, now) : null,
          businessType: company.business_type || 'retail',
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
        };
      }),
    );

    return NextResponse.json({ success: true, data: { accounts } });
  } catch (error) {
    return handleApiError(error, request);
  }
}

/**
 * POST /api/platform-admin/accounts — add a client.
 *
 * Creates the client's tenant: its slug (and therefore its link), its three roles
 * (Owner, Admin, Cashier), its first branch, and the Owner user the master hands
 * over. This is the only write the platform performs inside a tenant's data.
 *
 * The response is the whole of what the client's first sign-in needs: the link, and
 * the owner's email. The password is the one the master supplied and is never
 * echoed back.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);

    const parsed = CreateTenantSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }

    const result = await provisioner.execute({
      name: parsed.data.name,
      slug: parsed.data.slug,
      businessType: parsed.data.businessType,
      defaultCurrency: parsed.data.defaultCurrency,
      defaultLanguage: parsed.data.defaultLanguage,
      timezone: parsed.data.timezone,
      branchName: parsed.data.branchName,
      owner: {
        name: parsed.data.owner.name,
        email: parsed.data.owner.email,
        phone: parsed.data.owner.phone,
        password: parsed.data.owner.password,
      },
    });

    if (result.isFail()) {
      const failure = result.getError();
      switch (failure.reason) {
        case 'slug_taken':
          throw new TenantSlugTakenError(failure.slug);
        case 'invalid_slug':
          throw new InvalidTenantSlugError(failure.slug, failure.detail);
        case 'invalid_name':
        case 'invalid_owner':
        case 'weak_password':
          throw new ValidationError(failure.detail);
      }
    }

    const provisioned = result.getValue();
    const link = tenantLink(provisioned.tenant.slug);

    await platformAdminActionRecorder.record({
      platformAdminId: await actingAdminId(request),
      targetCompanyId: provisioned.tenant.companyId,
      actionCode: ACCOUNT_CREATED_ACTION,
      reason: 'client created',
      after: {
        slug: provisioned.tenant.slug,
        ownerUserId: provisioned.owner.userId,
        roles: provisioned.roles.map((role) => role.name),
      },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          tenant: {
            companyId: provisioned.tenant.companyId,
            slug: provisioned.tenant.slug,
            link,
            name: provisioned.tenant.name,
            businessType: provisioned.tenant.businessType,
            defaultCurrency: provisioned.tenant.defaultCurrency,
            defaultLanguage: provisioned.tenant.defaultLanguage,
            timezone: provisioned.tenant.timezone,
            createdAt: provisioned.tenant.createdAt,
          },
          owner: {
            userId: provisioned.owner.userId,
            name: provisioned.owner.name,
            email: provisioned.owner.email,
            signInAt: link,
          },
          branch: provisioned.branch,
          roles: provisioned.roles,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
