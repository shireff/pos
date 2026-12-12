/**
 * The single source of truth for audit action codes (Security.md §5).
 *
 * The code union, the catalog documentation and the routes that write entries
 * used to be three lists that had to agree by hand, and they drifted: codes
 * existed with no route, and categories were audited with no code to record them
 * under. This table is now the only place a code is declared. The union is
 * derived from it, docs/Event_Catalog.md §12 is generated from it, and
 * audit-action-codes.test.ts fails when either drifts.
 */
export interface AuditActionDefinition {
  /** The code stored in `audit_entries.action_code`. */
  readonly code: string;
  /** Security.md §5 category the action belongs to. */
  readonly category: string;
  /** The domain event in docs/Event_Catalog.md this entry records. */
  readonly event: string;
  /** What the entry means, in one sentence. */
  readonly description: string;
}

export const AUDIT_ACTION_CODES = [
  // ── Authentication ───────────────────────────────────────────────────────
  {
    code: 'user.login',
    category: 'Authentication',
    event: 'UserAuthenticated',
    description: 'A user signed in, online or with the offline PIN.',
  },
  {
    code: 'user.logout',
    category: 'Authentication',
    event: 'UserAuthenticated',
    description: 'A user signed out and their refresh token was revoked.',
  },
  {
    code: 'user.login_failed',
    category: 'Authentication',
    event: 'UserLoginFailed',
    description: 'A sign-in attempt failed. The credential is never recorded.',
  },
  {
    code: 'user.password_changed',
    category: 'Authentication',
    event: 'UserAuthenticated',
    description: 'A user changed their password.',
  },
  {
    code: 'user.password_reset',
    category: 'Authentication',
    event: 'UserAuthenticated',
    description: 'Another user inside the tenant reset this password. The password is never recorded.',
  },
  {
    code: 'user.pin_changed',
    category: 'Authentication',
    event: 'OfflinePinChanged',
    description: 'A user set or changed the offline PIN. The PIN is never recorded.',
  },

  // ── Permissions and roles ────────────────────────────────────────────────
  {
    code: 'tenant.created',
    category: 'Permissions and roles',
    event: 'TenantCreated',
    description: 'A client was added: its slug, its three roles and its first Owner user were created.',
  },
  {
    code: 'role.permission_changed',
    category: 'Permissions and roles',
    event: 'PermissionRoleChanged',
    description: 'A role gained or lost a permission, or a user was assigned a role.',
  },

  // ── Catalog and pricing ──────────────────────────────────────────────────
  {
    code: 'settings.receipt_changed',
    category: 'Catalog and pricing',
    event: 'SettingsChanged',
    description: 'The receipt font or size of this tenant was changed by its Owner.',
  },
  {
    code: 'data.reset',
    category: 'Data',
    event: 'CompanyDataReset',
    description:
      'A shop was zeroed: the scopes erased, the rows removed, the period closed and the backup that holds the data.',
  },
  {
    code: 'settings.changed',
    category: 'Catalog and pricing',
    event: 'SettingsChanged',
    description:
      'A tenant setting changed: which setting, at which branch, the value before and after, and who changed it. Numbering, till input mode and the public menu switch all record here.',
  },
  {
    code: 'product.price_changed',
    category: 'Catalog and pricing',
    event: 'ProductUpdated',
    description: 'A price change was requested, approved or rejected.',
  },
  {
    code: 'product.archived',
    category: 'Catalog and pricing',
    event: 'ProductArchived',
    description: 'A product was archived.',
  },
  {
    code: 'catalog.menu_imported',
    category: 'Catalog and pricing',
    event: 'ProductUpdated',
    description: 'A menu sheet was imported: who imported it and how many rows were created, updated or skipped.',
  },

  // ── Tax ──────────────────────────────────────────────────────────────────
  {
    code: 'tax.exemption_setting_changed',
    category: 'Tax',
    event: 'TaxExemptionSettingChanged',
    description: 'The tax-exemption switch was turned on or off for a business.',
  },
  {
    code: 'tax.product_exempted',
    category: 'Tax',
    event: 'ProductTaxExemptionChanged',
    description: 'A product was marked exempt or zero-rated, with the schedule entry it was placed under.',
  },
  {
    code: 'tax.product_exemption_cleared',
    category: 'Tax',
    event: 'ProductTaxExemptionChanged',
    description: 'A product stopped being exempt, recording the entry that was removed.',
  },

  // ── Inventory ────────────────────────────────────────────────────────────
  {
    code: 'stock.adjusted',
    category: 'Inventory',
    event: 'StockMovementRecorded',
    description: 'Stock was adjusted by hand, with a reason.',
  },

  // ── Sales ────────────────────────────────────────────────────────────────
  {
    code: 'order.voided',
    category: 'Sales',
    event: 'OrderVoided',
    description: 'A completed order was voided.',
  },
  {
    code: 'return.approved',
    category: 'Sales',
    event: 'ReturnApproved',
    description: 'A return was approved, restoring stock and reversing loyalty.',
  },
  {
    code: 'return.rejected',
    category: 'Sales',
    event: 'ReturnRejected',
    description: 'A return was rejected. Stock and loyalty are untouched.',
  },

  // ── CRM ──────────────────────────────────────────────────────────────────
  {
    code: 'customer.merged',
    category: 'CRM',
    event: 'CustomerMerged',
    description: 'Two customer records were merged into one.',
  },

  // ── Promotions ───────────────────────────────────────────────────────────
  {
    code: 'discount.rule_changed',
    category: 'Promotions',
    event: 'DiscountRuleCreated',
    description: 'A discount rule was created, updated or deactivated.',
  },

  // ── Devices ──────────────────────────────────────────────────────────────
  {
    code: 'device.registered',
    category: 'Devices',
    event: 'DeviceRegistered',
    description: 'A device was bound to the company licence.',
  },
  {
    code: 'device.revoked',
    category: 'Devices',
    event: 'DeviceRevoked',
    description: 'A device was revoked and can no longer sync.',
  },

  // ── Subscription and licence ─────────────────────────────────────────────
  {
    code: 'license.requested',
    category: 'Subscription and licence',
    event: 'LicenseRequested',
    description: 'A tenant asked for a licence; it stays pending and unlocks nothing until approved.',
  },
  {
    code: 'license.issued',
    category: 'Subscription and licence',
    event: 'LicenseIssued',
    description: 'A licence was issued directly by the platform, active from the start.',
  },
  {
    code: 'license.approved',
    category: 'Subscription and licence',
    event: 'LicenseApproved',
    description: 'A pending licence was approved and its name became the tenant name.',
  },
  {
    code: 'license.suspended',
    category: 'Subscription and licence',
    event: 'LicenseSuspended',
    description: 'A licence was suspended, which stops selling without deleting anything.',
  },
  {
    code: 'license.revoked',
    category: 'Subscription and licence',
    event: 'LicenseRevoked',
    description: 'A licence was revoked permanently.',
  },
  {
    code: 'license.terms_updated',
    category: 'Subscription and licence',
    event: 'LicenseTermsUpdated',
    description: 'The dates, limits or name of a licence were changed by the platform.',
  },
  {
    code: 'subscription.changed',
    category: 'Subscription and licence',
    event: 'SubscriptionChanged',
    description: 'A subscription, plan or trial changed.',
  },

  // ── Backup ───────────────────────────────────────────────────────────────
  {
    code: 'backup.triggered',
    category: 'Backup',
    event: 'BackupTriggered',
    description: 'A backup was created.',
  },
  {
    code: 'backup.restored',
    category: 'Backup',
    event: 'BackupRestored',
    description: 'A backup was restored over the live data.',
  },
  {
    code: 'backup.schedule_changed',
    category: 'Backup',
    event: 'BackupScheduleChanged',
    description: 'The daily backup time, or which automatic backups are on, was changed.',
  },

  // ── Sync ─────────────────────────────────────────────────────────────────
  {
    code: 'sync.conflict_resolved',
    category: 'Sync',
    event: 'SyncConflictResolved',
    description: 'A sync conflict was resolved by hand.',
  },
  // ── Accounting ───────────────────────────────────────────────────────────
  {
    code: 'accounting.voucher.posted',
    category: 'Accounting',
    event: 'VoucherPosted',
    description: 'A receipt or payment voucher was posted and moved money in the books.',
  },
  {
    code: 'accounting.voucher.reversed',
    category: 'Accounting',
    event: 'VoucherReversed',
    description: 'A posted voucher was reversed by a contra voucher, with the reason recorded.',
  },
  {
    code: 'accounting.chart.changed',
    category: 'Accounting',
    event: 'ChartOfAccountsChanged',
    description: 'The chart of accounts was seeded or an account was added to it.',
  },
] as const satisfies readonly AuditActionDefinition[];

/** Every audit action code. Derived from the table, never declared separately. */
export type AuditActionCode = (typeof AUDIT_ACTION_CODES)[number]['code'];

/** The codes as a set, for validation at the edges. */
export const AUDIT_ACTION_CODE_SET: ReadonlySet<string> = new Set(
  AUDIT_ACTION_CODES.map((definition) => definition.code),
);

/** Renders the catalog table for docs/Event_Catalog.md §12. */
export function renderAuditActionCodeTable(): string {
  const header = '| Code | Category | Catalog event | What it records |\n|---|---|---|---|';
  const rows = AUDIT_ACTION_CODES.map(
    (definition) =>
      `| \`${definition.code}\` | ${definition.category} | ${definition.event} | ${definition.description} |`,
  );
  return [header, ...rows].join('\n');
}
