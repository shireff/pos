/* eslint-disable @typescript-eslint/no-explicit-any */
import { Int32 } from 'mongodb';

/**
 * A working license for the demo company.
 *
 * Every developer who starts on this repo needs a license before anything can be
 * sold, and the way that gets worked around — commenting the check out, or
 * hand-editing a record — hides a real failure. This seeds one active license for
 * the demo company so a fresh database sells from the first minute.
 *
 * It is deliberately a seed and not a fallback: production code never invents a
 * license. Running it again is a no-op, and it never touches a company that
 * already has an active license.
 */
export const DEMO_COMPANY_ID = 'demo-company-001';
export const DEMO_LICENSE_ID = 'demo-license-001';

export interface SeedLicenseResult {
  readonly seeded: boolean;
  readonly companyId: string | null;
  readonly reason: string;
}

export async function seedDemoLicense(db: any): Promise<SeedLicenseResult> {
  const companies = db.collection('companies');
  const company =
    (await companies.findOne({ _id: DEMO_COMPANY_ID })) ??
    (await companies.findOne({ is_deleted: { $ne: true } }));

  if (!company) {
    return {
      seeded: false,
      companyId: null,
      reason: 'no company yet; run scripts/seed-demo-data.mjs and then the seeds again',
    };
  }

  const licenses = db.collection('licenses');
  const companyId = String(company._id);
  const active = await licenses.findOne({ company_id: companyId, status: 'active' });
  if (active) {
    return { seeded: false, companyId, reason: 'the company already has an active license' };
  }

  const now = new Date();
  const validTo = new Date(now);
  validTo.setUTCFullYear(validTo.getUTCFullYear() + 1);

  await licenses.updateOne(
    { _id: DEMO_LICENSE_ID },
    {
      $setOnInsert: {
        _id: DEMO_LICENSE_ID,
        company_id: companyId,
        license_number: `LIC-${now.getUTCFullYear()}-DEMO0001`,
        issued_by: 'seed',
        issued_at: now,
        valid_from: now,
        valid_to: validTo,
        status: 'active',
        license_name: String(company.name ?? 'Demo Company'),
        points_of_sale_limit: new Int32(5),
        allow_multiple_pos: true,
        approved_at: now,
        approved_by: 'seed',
        notes: 'Seeded for local development. Issue or approve a license from the master panel to replace it.',
        created_at: now,
        updated_at: now,
      },
    },
    { upsert: true },
  );

  return { seeded: true, companyId, reason: 'seeded an active demo license' };
}
