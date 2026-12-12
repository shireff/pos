import { DEFAULT_TENDERS } from '@packages/domain-sales';
import { Identifier } from '@packages/shared-kernel';
import type { TenantProvisioningPorts } from '@packages/application-identity';
import { Branch, Company, Role, User, UserBranchRole } from '@packages/domain-identity';
import { CASH_SUPPLIER_NAME } from '@packages/domain-purchasing';
import { getMongoDb } from './cloud-db';
import { publishCompanySnapshot } from './company-sync';

/**
 * MongoDB implementation of the tenant-provisioning ports.
 *
 * Every write here lands in the tenant's own collections. There is no platform-side
 * copy of a tenant's users, roles or settings: the master console reads these same
 * rows, which is what makes an Owner's change visible there immediately.
 *
 * `roles` gets both shapes a reader in this codebase uses — the `permission_ids`
 * array the login route reads to mint a token, and `role_permissions` rows the
 * RBAC resolver reads. They are written together here and nowhere else, so the two
 * readers cannot see different grants; collapsing them into one is a follow-up
 * recorded in docs/Tenant_Isolation.md.
 */
/** These collections are keyed by string ids, not ObjectIds. */
type Doc = Record<string, unknown> & { _id: string };

export class MongoTenantProvisioning implements TenantProvisioningPorts {
  /**
   * The shop's books, created the moment the shop is.
   *
   * Imported here rather than at the top of the file so the accounting wiring and
   * this file do not load each other in a cycle: provisioning is the only place
   * that needs the books at birth, and the import happens once, on that path.
   */
  public async seedChart(input: {
    companyId: string;
    branchId: string;
    branchName: string;
  }): Promise<void> {
    const { getAccountingDeps } = await import('./accounting-deps');
    await getAccountingDeps().seedChart.execute({
      companyId: input.companyId,
      branchId: input.branchId,
      branchName: input.branchName,
    });
  }

  public async isSlugTaken(slug: string): Promise<boolean> {
    const db = await getMongoDb();
    const existing = await db.collection<Doc>('companies').findOne({ slug });
    return existing !== null;
  }

  public async saveCompany(company: Company): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    await db.collection<Doc>('companies').insertOne({
      _id: company.id,
      slug: company.slug,
      name: company.name,
      business_type: company.businessType,
      default_currency: company.defaultCurrency,
      default_language: company.defaultLanguage,
      timezone: company.timezone,
      eta_enabled: company.etaEnabled,
      // A new shop takes cash and card until the platform says otherwise. The
      // same pair the migration backfilled, from the same constant the till reads.
      enabled_tender_types: [...DEFAULT_TENDERS],
      // No logo_url: the companies validator (migration 030) refuses properties it
      // does not declare, and nothing in the product reads a stored logo yet.
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });

    // Every purchase names a supplier, and a shop that has just been set up has
    // entered none. The cash supplier is created with the tenant so the first
    // purchase can be raised on day one instead of being blocked behind a vendor
    // the owner has not met yet. It is marked `is_cash`, which the aggregate reads
    // to refuse every edit and every delete.
    await db.collection<Doc>('suppliers').insertOne({
      _id: Identifier.generate(),
      company_id: company.id,
      name: { ...CASH_SUPPLIER_NAME },
      phone: '',
      payment_terms_days: 0,
      currency: company.defaultCurrency,
      is_active: true,
      is_cash: true,
      is_archived: false,
      archived_at: null,
      contacts: [],
      hlc_timestamp: now.toISOString(),
      sync_version: 1,
      created_at: now,
      updated_at: now,
    });

    // A client's first sync has nothing to apply and no row to apply it to: the
    // device is installed empty and the row exists only here. Publishing the
    // snapshot is what lets that install create the tenant it belongs to.
    await publishCompanySnapshot(company.id);
  }

  public async saveBranch(branch: Branch): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    await db.collection<Doc>('branches').insertOne({
      _id: branch.id,
      company_id: branch.companyId,
      name: branch.name,
      address: branch.address,
      is_active: branch.isActive,
      created_at: now,
      updated_at: now,
    });

    // Every shop has at least one place its stock sits, and the till cannot stock
    // or sell an item without one: a new tenant gets its branch's store, marked
    // default, so the owner can sell on the first day instead of being asked to
    // create a warehouse before anything works.
    await db.collection<Doc>('warehouses').insertOne({
      _id: Identifier.generate(),
      company_id: branch.companyId,
      branch_id: branch.id,
      name: `${branch.name} Store`,
      address: branch.address ?? '',
      is_default: true,
      is_active: true,
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });
  }

  public async createPermissions(
    companyId: string,
    codes: readonly string[],
  ): Promise<Map<string, string>> {
    const db = await getMongoDb();
    const byCode = new Map<string, string>();
    const now = new Date();

    const docs = codes.map((code) => {
      const id = Identifier.generate();
      byCode.set(code, id);
      const [module, ...rest] = code.split('.');
      return {
        _id: id,
        company_id: companyId,
        code,
        module,
        action: rest.join('.'),
        is_system: true,
        is_deleted: false,
        created_at: now,
        updated_at: now,
      };
    });

    if (docs.length > 0) {
      await db.collection<Doc>('permissions').insertMany(docs);
    }
    return byCode;
  }

  public async saveRole(role: Role): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    await db.collection<Doc>('roles').insertOne({
      _id: role.id,
      company_id: role.companyId,
      name: role.name,
      is_system_role: role.isSystemRole,
      permission_ids: [...role.permissionIds],
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });

    if (role.permissionIds.length > 0) {
      await db.collection<Doc>('role_permissions').insertMany(
        role.permissionIds.map((permissionId) => ({
          _id: Identifier.generate(),
          role_id: role.id,
          permission_id: permissionId,
          created_at: now,
        })),
      );
    }
  }

  public async saveUser(user: User): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    await db.collection<Doc>('users').insertOne({
      _id: user.id,
      company_id: user.companyId,
      name: user.name,
      phone: user.phone,
      email: user.email,
      password_hash: user.passwordHash,
      offline_pin_hash: user.offlinePinHash,
      is_active: user.isActive,
      ...(user.defaultBranchId ? { default_branch_id: user.defaultBranchId } : {}),
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });
  }

  public async assignRole(assignment: UserBranchRole): Promise<void> {
    const db = await getMongoDb();
    await db.collection<Doc>('user_branch_roles').insertOne({
      _id: Identifier.generate(),
      user_id: assignment.userId,
      branch_id: assignment.branchId,
      role_id: assignment.roleId,
      created_at: new Date(),
    });
  }

  public async startTrial(companyId: string): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    const trialEndsAt = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);

    // The trial is the licensing lane's record; this only opens it so a freshly
    // created client has a status the master console can show. The licence terms
    // themselves are not decided here.
    await db.collection<Doc>('subscriptions').updateOne(
      { company_id: companyId },
      {
        $setOnInsert: {
          _id: `sub_${companyId}`,
          company_id: companyId,
          status: 'trialing',
          trial_started_at: now,
          trial_ends_at: trialEndsAt,
          created_at: now,
          updated_at: now,
        },
      },
      { upsert: true },
    );
  }
}
