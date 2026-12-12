import { Result } from '@packages/shared-kernel';
import {
  TENANT_ROLES,
  TENANT_ROLE_NAMES,
  tenantRolePermissions,
  type TenantRoleKey,
} from '@packages/shared-kernel';
import {
  Branch,
  Company,
  Role,
  TenantSlug,
  User,
  UserBranchRole,
  tradeWithheldPermissions,
  type BusinessType,
} from '@packages/domain-identity';
import type { PasswordHasher } from '../ports';

/**
 * Creating a client: the one operation the master performs that makes a tenant.
 *
 * It creates the tenant's slug (the client's link), its three roles, its first
 * branch, and the Owner user who will run it. The master never holds a tenant's
 * users or settings afterwards — it reads the tenant's own record — so this is the
 * only moment the platform writes into a tenant's data at all.
 */
export interface ProvisionTenantInput {
  /** The client's trading name, shown in the master console and on receipts. */
  name: string;
  /**
   * The link label. Required: a tenant without a slug has no link to sign in on,
   * and deriving one silently would hand a client a name nobody chose.
   */
  slug: string;
  /**
   * The trade this shop is in. Required: every shop has one, and a client created
   * with no trade is a client the product cannot set up — its units, its batches
   * and its tables all follow from this. The type used to default to `other`,
   * which is not a trade at all and was the only place that value was ever used.
   */
  businessType: BusinessType;
  defaultCurrency?: string;
  defaultLanguage?: 'ar' | 'en';
  timezone?: string;
  /**
   * The country the shop trades in, which decides whose tax rules its documents
   * follow. Absent means derived from the currency the licence is sold in — a
   * tenant billed in SAR is a Saudi tenant — and Egypt otherwise, which is the
   * product's default regime.
   */
  countryCode?: 'EG' | 'SA';
  owner: {
    name: string;
    email: string;
    phone?: string;
    /** The password the master sets for this client's owner. Never stored or logged in the clear. */
    password: string;
  };
  /** Defaults to "Main Branch": the first branch the owner's session is scoped to. */
  branchName?: string;
}

export interface ProvisionTenantOutput {
  tenant: {
    companyId: string;
    slug: string;
    name: string;
    businessType: BusinessType;
    defaultCurrency: string;
    defaultLanguage: 'ar' | 'en';
    timezone: string;
    createdAt: string;
  };
  owner: { userId: string; name: string; email: string };
  branch: { branchId: string; name: string };
  roles: Array<{ roleId: string; name: string; key: TenantRoleKey; permissionCount: number }>;
}

/**
 * Why a client could not be created. Each reason is something the person in the
 * master console can act on, so they are returned rather than thrown.
 */
export type ProvisionTenantFailure =
  | { reason: 'invalid_slug'; slug: string; detail: string }
  | { reason: 'slug_taken'; slug: string }
  | { reason: 'invalid_name'; detail: string }
  | { reason: 'invalid_owner'; detail: string }
  | { reason: 'weak_password'; detail: string };

/** The storage this use case needs. Implemented against MongoDB in the backend. */
export interface TenantProvisioningPorts {
  isSlugTaken(slug: string): Promise<boolean>;
  saveCompany(company: Company): Promise<void>;
  saveBranch(branch: Branch): Promise<void>;
  /** Creates one permission row per code for this tenant and returns code → id. */
  createPermissions(companyId: string, codes: readonly string[]): Promise<Map<string, string>>;
  saveRole(role: Role): Promise<void>;
  saveUser(user: User): Promise<void>;
  assignRole(assignment: UserBranchRole): Promise<void>;
  /** Opens the tenant's trial subscription, which is what the master console shows as its status. */
  startTrial(companyId: string): Promise<void>;
  /**
   * Creates the company's chart of accounts and its first branch's drawer.
   *
   * A shop born without a chart cannot post anything: the till refuses the first
   * sale because there is no cash account to debit. Provisioning is the one moment
   * a tenant exists with no history, so this is where the books start. Optional so
   * a caller with no accounting wiring still compiles; the backend always supplies it.
   */
  seedChart?(input: { companyId: string; branchId: string; branchName: string }): Promise<void>;
}

const DEFAULT_CURRENCY = 'EGP';
const DEFAULT_LANGUAGE: 'ar' | 'en' = 'ar';
const DEFAULT_TIMEZONE = 'Africa/Cairo';
const DEFAULT_BRANCH_NAME = 'Main Branch';
const MIN_PASSWORD_LENGTH = 8;

/**
 * The three roles, by their matrix names. The names come from the shared model
 * rather than being typed here: a role created under a name the matrix does not
 * know would be a role with no permissions at all, which is exactly the bug this
 * constant prevents.
 */
const ROLE_KEYS: ReadonlyArray<{ key: TenantRoleKey; name: string }> = [
  { key: 'cashier', name: TENANT_ROLES.cashier },
  { key: 'admin', name: TENANT_ROLES.admin },
  { key: 'owner', name: TENANT_ROLES.owner },
];

export class ProvisionTenant {
  public constructor(
    private readonly ports: TenantProvisioningPorts,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  public async execute(
    input: ProvisionTenantInput,
  ): Promise<Result<ProvisionTenantOutput, ProvisionTenantFailure>> {
    const name = input.name?.trim() ?? '';
    if (name.length === 0) {
      return Result.fail({ reason: 'invalid_name', detail: 'name is required' });
    }

    const parsedSlug = TenantSlug.parse(input.slug ?? '');
    if (parsedSlug.isFail()) {
      return Result.fail({
        reason: 'invalid_slug',
        slug: input.slug ?? '',
        detail: parsedSlug.getError(),
      });
    }
    const slug = parsedSlug.getValue();

    // The slug is unique across the platform, checked before anything is written:
    // a second tenant on the same link would receive the first one's traffic.
    if (await this.ports.isSlugTaken(slug.value)) {
      return Result.fail({ reason: 'slug_taken', slug: slug.value });
    }

    const ownerEmail = input.owner?.email?.trim().toLowerCase() ?? '';
    if (!ownerEmail.includes('@') || ownerEmail.length < 3) {
      return Result.fail({ reason: 'invalid_owner', detail: 'a valid owner email is required' });
    }
    const ownerName = input.owner?.name?.trim() ?? '';
    if (ownerName.length === 0) {
      return Result.fail({ reason: 'invalid_owner', detail: 'an owner name is required' });
    }
    if ((input.owner?.password ?? '').length < MIN_PASSWORD_LENGTH) {
      return Result.fail({
        reason: 'weak_password',
        detail: `the owner password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }

    const company = Company.create({
      slug: slug.value,
      name,
      businessType: input.businessType,
      defaultCurrency: input.defaultCurrency ?? DEFAULT_CURRENCY,
      defaultLanguage: input.defaultLanguage ?? DEFAULT_LANGUAGE,
      timezone: input.timezone ?? DEFAULT_TIMEZONE,
      countryCode: input.countryCode ?? (input.defaultCurrency === 'SAR' ? 'SA' : 'EG'),
      etaEnabled: false,
      logoUrl: null,
    });
    await this.ports.saveCompany(company);

    const branch = Branch.create({
      companyId: company.id,
      name: input.branchName?.trim() || DEFAULT_BRANCH_NAME,
      address: '',
      warehouseId: null,
      workingHoursOverride: null,
      isActive: true,
    });
    await this.ports.saveBranch(branch);

    // The books start with the shop, not with the first sale: the chart and this
    // branch's drawer exist before anybody signs in, so the first sale has an
    // account to debit and the owner opens the accounts screen on a full chart.
    await this.ports.seedChart?.({
      companyId: company.id,
      branchId: branch.id,
      branchName: branch.name,
    });

    // Every tenant permission gets a row scoped to this tenant, so a role's grant
    // is a set of ids inside one company and can never name another tenant's row.
    // The roles are created for the trade this client was provisioned as: a code
    // the shop cannot use is never granted, and never created as a row here.
    // Withholding the same set from all three roles keeps them nested.
    const withheld = new Set(tradeWithheldPermissions(company.businessType));
    const grantedFor = (roleName: string): string[] =>
      tenantRolePermissions(roleName).filter((code) => !withheld.has(code));

    const codes = TENANT_ROLE_NAMES.flatMap((roleName) => grantedFor(roleName));
    const permissionIdsByCode = await this.ports.createPermissions(company.id, [
      ...new Set(codes),
    ]);

    const roles: ProvisionTenantOutput['roles'] = [];
    const roleIdsByName = new Map<string, string>();

    for (const { key, name: roleName } of ROLE_KEYS) {
      const granted = grantedFor(roleName);
      const permissionIds = granted
        .map((code) => permissionIdsByCode.get(code))
        .filter((id): id is string => typeof id === 'string');

      if (permissionIds.length === 0) {
        // A role with no permissions is a role nobody can use; failing here names
        // the matrix drift instead of shipping a silent empty role.
        throw new Error(`ProvisionTenant: role "${roleName}" resolved to no permissions`);
      }

      const role = Role.create({
        companyId: company.id,
        name: roleName,
        isSystemRole: true,
        permissionIds,
      });
      await this.ports.saveRole(role);
      roleIdsByName.set(roleName, role.id);
      roles.push({ roleId: role.id, name: roleName, key, permissionCount: permissionIds.length });
    }

    const ownerRoleId = roleIdsByName.get('Owner');
    if (!ownerRoleId) {
      // Unreachable unless ROLE_KEYS loses Owner, which the three-role model forbids.
      throw new Error('ProvisionTenant: the Owner role was not created');
    }

    const passwordHash = await this.passwordHasher.hash(input.owner.password);
    const owner = User.create({
      companyId: company.id,
      name: ownerName,
      phone: input.owner.phone?.trim() ?? '',
      email: ownerEmail,
      passwordHash,
      isActive: true,
      defaultBranchId: branch.id,
    });
    await this.ports.saveUser(owner);
    await this.ports.assignRole(
      UserBranchRole.create({ userId: owner.id, branchId: branch.id, roleId: ownerRoleId }),
    );

    await this.ports.startTrial(company.id);

    return Result.ok<ProvisionTenantOutput, ProvisionTenantFailure>({
      tenant: {
        companyId: company.id,
        slug: company.slug,
        name: company.name,
        businessType: company.businessType,
        defaultCurrency: company.defaultCurrency,
        defaultLanguage: company.defaultLanguage,
        timezone: company.timezone,
        createdAt: company.createdAt,
      },
      owner: { userId: owner.id, name: owner.name, email: owner.email },
      branch: { branchId: branch.id, name: branch.name },
      roles,
    });
  }
}
