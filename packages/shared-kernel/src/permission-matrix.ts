export const ALL_PERMISSION_CODES = [
  'company.view',
  'company.edit',
  'branch.view',
  'branch.create',
  'branch.edit',
  'branch.archive',
  'warehouse.view',
  'warehouse.create',
  'warehouse.edit',
  'users.view',
  'users.create',
  'users.edit',
  'users.deactivate',
  // Resetting another user's password inside the tenant. Owner-only by default:
  // it is the one user-management action that hands over an account.
  'users.reset_password',
  'roles.view',
  'roles.create_custom',
  'roles.edit',
  'roles.assign',
  'permissions.view_matrix',
  'shift.configure_hours',
  'approval_workflow.configure',
  'catalog.view',
  'catalog.create',
  'catalog.edit',
  'catalog.delete',
  // Menu sub-groups: the category tree a cashier builds so the till is
  // categorised. Added with the three-role model, because "add sub-groups" was a
  // capability the product asked a cashier to hold and no code expressed it.
  'catalog.category.manage',
  'catalog.price.edit',
  'catalog.barcode.generate',
  'catalog.bundle.configure',
  'catalog.unit_conversion.edit',
  'inventory.view',
  'inventory.adjust',
  'inventory.adjust.approve',
  'inventory.batch.manage',
  'inventory.transfer.create',
  'inventory.transfer.approve',
  'inventory.transfer.receive',
  'sales.create',
  'sales.view',
  'sales.discount.apply',
  'sales.discount.approve',
  'sales.void',
  'sales.refund.approve',
  'sales.return.create',
  'sales.cash_drawer.open_no_sale',
  'sales.shift.open_close',
  'sales.shift.reconciliation.view',
  'purchasing.supplier.view',
  'purchasing.supplier.manage',
  // Reading the purchase list is its own act: an accountant or a branch manager
  // reads what was ordered without raising orders themselves.
  'purchasing.po.view',
  'purchasing.po.create',
  'purchasing.po.approve',
  'purchasing.po.receive',
  'purchasing.invoice.record',
  'purchasing.invoice.ocr_import',
  'customers.view',
  'customers.create',
  'customers.edit',
  'customers.credit.manage',
  'customers.loyalty.redeem',
  'customers.loyalty.configure',
  'payments.tender.record',
  'payments.provider.configure',
  'promotions.discount.create',
  'promotions.coupon.create',
  'promotions.campaign.manage',
  'promotions.view',
  'tax.rules.view',
  'tax.rules.edit',
  'tax.eta.activate_module',
  'tax.eta.submit_invoice',
  'tax.eta.view_status',
  'warehouse.central.designate',
  'warehouse.reorder_point.edit',
  'warehouse.reorder_point.accept_ai_suggestion',
  // The books: reading the chart, the vouchers and the reports; posting a
  // voucher; reversing one; and changing the chart itself.
  'accounting.view',
  'accounting.voucher.post',
  'accounting.voucher.reverse',
  'accounting.chart.manage',
  'reports.view.sales',
  'reports.view.financial',
  'reports.view.inventory',
  'reports.view.employees',
  'reports.view.customers',
  'reports.view.purchasing',
  'reports.view',
  'reports.branch_comparison.view',
  'reports.all_branches',
  'reports.export',
  'reports.schedule_delivery',
  'notifications.preferences.edit_own',
  'notifications.preferences.edit_others',
  'notifications.billing_trial.view',
  'ai.assistant.use',
  'ai.predictions.view',
  'ai.recommendation.accept_reject',
  'ai.fraud_alerts.view',
  'ai.health_score.view',
  'ai.ocr.use',
  'ai.insight_feedback.submit',
  'sync.status.view',
  'sync.conflicts.view',
  'sync.conflicts.resolve',
  'sync.conflicts.resolve.security_sensitive',
  'sync.device.register',
  'sync.device.revoke',
  'audit.view',
  'security.session.manage_own',
  'security.session.revoke_others',
  'security.encryption_status.view',
  'settings.company.edit',
  'settings.branch.edit',
  'settings.hardware.configure',
  'settings.localization.edit',
  // The tenant's receipt font and size (ReceiptSettings). Owner-only by default.
  'settings.receipt.edit',
  'devices.view',
  'devices.manage',
  'backup.trigger_manual',
  'backup.configure_schedule',
  'backup.restore',
  'backup.view_history',
  'subscription.view',
  'subscription.upgrade',
  'subscription.billing_history.view',
  'data.export.reports',
  'data.export.catalog',
  'data.export.customers',
  'data.import.catalog',
  'platform.accounts.view',
  'platform.accounts.plan.change',
  'platform.accounts.override.grant',
  'platform.accounts.suspend',
  'platform.accounts.reactivate',
  'platform.accounts.trial.extend',
  'platform.audit.view',
  'platform.admins.manage',
  // Added when phase 18 (Security & Advanced Permissions) was implemented.
  // These three were invented by that phase spec and existed nowhere else: not
  // in this registry, not in docs/Permission_Matrix.md. They are declared here so
  // the endpoints that must enforce them have a code to enforce, and they are
  // Owner-only because Owner is built from this whole list and no other system
  // role lists them.
  'security.roles.manage',
  'security.permissions.view',
  'company.settings.manage',
  // Zeroing a shop. One code per thing that can be erased, because the owner may
  // let an accountant reset the books without letting them delete the sales the
  // tax return names. Owner-only by default: nothing in the product grants these
  // to another role.
  'data.reset.sales',
  'data.reset.inventory',
  'data.reset.customers',
  'data.reset.accounts',
  // Cashier actions at the till. One code per tender type rather than one
  // for "take payment", because the risk is not the same: cash leaves the
  // drawer, customer credit gives goods away on account. A test asserts every
  // TenderType in the domain union has a code here, so a new tender type
  // cannot ship unguarded.
  'sales.tender.cash',
  'sales.tender.card',
  'sales.tender.vodafone_cash',
  'sales.tender.orange_cash',
  'sales.tender.etisalat_cash',
  'sales.tender.we_pay',
  'sales.tender.instapay',
  'sales.tender.bank_transfer',
  'sales.tender.customer_credit',
  'sales.tender.store_credit',
  'sales.line.remove',
  'sales.stock_count.perform',
  // Capabilities the platform gates: sold features and compliance exposures.
  'sales.price.override',
  'sales.quantity.override',
  'sales.quotation.create',
  'printing.quotation.issue',
  'sales.expired_batch.override',
  // Documents that leave the printer, plus the menu a customer reads. The names
  // are the print service's, so the register, the server and the print service
  // check one spelling of one act. A reprint of an already-issued tax invoice is
  // its own code: producing a second copy of a fiscal document is the act an
  // auditor asks about, and it is not the same authority as issuing the first.
  'printing.receipt.print',
  'printing.invoice.print',
  'printing.invoice.reprint',
  'printing.return.print',
  'printing.report.print',
  'catalog.menu.publish',
] as const;

type PermissionMatrixValue = readonly PermissionCode[];

/**
 * The permission codes that belong to the Platform Administration realm.
 *
 * No tenant role may hold one of these, including Owner: Platform Administration
 * is a separate authentication realm with its own signing key (Security.md §11.1),
 * and a tenant Owner who held `platform.accounts.suspend` in a token would be a
 * privilege-escalation path the realm split exists to prevent. Owner used to be
 * built from the whole catalog, which silently included these; it is built from
 * the tenant codes instead, and `tenant-roles.test.ts` holds the line.
 */
export const PLATFORM_PERMISSION_CODES: readonly PermissionCode[] = ALL_PERMISSION_CODES.filter(
  (code) => code.startsWith('platform.'),
) as readonly PermissionCode[];

/** Every permission code a tenant role may hold, in catalog order. */
export const TENANT_PERMISSION_CODES: readonly PermissionCode[] = ALL_PERMISSION_CODES.filter(
  (code) => !code.startsWith('platform.'),
) as readonly PermissionCode[];

/** True when the code belongs to the Platform Administration realm. */
export function isPlatformPermission(code: string): boolean {
  return code.startsWith('platform.');
}

export const SYSTEM_ROLE_PERMISSION_MATRIX: Record<string, PermissionMatrixValue> = {
  Owner: [...TENANT_PERMISSION_CODES],
  'Company Administrator': [
    'company.view',
    'company.edit',
    'branch.view',
    'branch.create',
    'branch.edit',
    'warehouse.view',
    'warehouse.create',
    'warehouse.edit',
    'users.view',
    'users.create',
    'users.edit',
    'roles.view',
    'roles.assign',
    'catalog.view',
    'catalog.create',
    'catalog.edit',
    'catalog.category.manage',
    'inventory.view',
    'inventory.adjust',
    'inventory.batch.manage',
    'sales.create',
    'sales.view',
    'sales.return.create',
    'sales.discount.apply',
    'sales.shift.open_close',
    'payments.tender.record',
    // Every till code the Cashier holds, so the administrator can still stand at
    // the register and is a superset of the Cashier, which tenant-roles.test.ts
    // enforces.
    'sales.tender.cash',
    'sales.tender.card',
    'sales.tender.vodafone_cash',
    'sales.tender.orange_cash',
    'sales.tender.etisalat_cash',
    'sales.tender.we_pay',
    'sales.tender.instapay',
    'sales.tender.bank_transfer',
    'sales.tender.store_credit',
    'sales.line.remove',
    'sales.stock_count.perform',
    'printing.receipt.print',
    'printing.invoice.print',
    'printing.invoice.reprint',
    'printing.return.print',
    'printing.report.print',
    'catalog.menu.publish',
    // A vendor is a back-office record: the administrator buys for the shop, so
    // it reads and maintains the supplier list. The Cashier holds neither code,
    // which is what keeps adding or deleting a supplier off the till.
    'purchasing.supplier.view',
    'purchasing.supplier.manage',
    'purchasing.po.view',
    'purchasing.po.create',
    'purchasing.po.approve',
    'customers.view',
    'customers.create',
    'customers.edit',
    'reports.view.sales',
    'reports.view.financial',
    'reports.view.inventory',
    'sync.status.view',
    'audit.view',
    'settings.company.edit',
    'settings.branch.edit',
    'subscription.view',
    'backup.view_history',
    'backup.restore',
  ],
  'Branch Manager': [
    'branch.view',
    'warehouse.view',
    'inventory.view',
    'inventory.adjust',
    'sales.create',
    'sales.view',
    'sales.discount.apply',
    'printing.receipt.print',
    'printing.invoice.print',
    'printing.invoice.reprint',
    'printing.return.print',
    'printing.report.print',
    'users.view',
    'roles.view',
    'catalog.view',
    'reports.view.sales',
    'reports.view.inventory',
    'sync.status.view',
    'customers.view',
    'customers.create',
    'customers.edit',
    'subscription.view',
  ],
  'Assistant Manager': [
    'inventory.view',
    'inventory.adjust',
    'sales.create',
    'sales.view',
    'sales.discount.apply',
    'customers.view',
    'reports.view.sales',
    'sync.status.view',
    'subscription.view',
  ],
  // Cashier is the till role the product describes: sell, take returns, add and
  // edit items with their images, and build the menu's sub-groups.
  Cashier: [
    'sales.create',
    'sales.view',
    'sales.return.create',
    'sales.shift.open_close',
    'customers.view',
    'customers.create',
    'payments.tender.record',
    // Every till action the cashier is expected to perform, one code each, so
    // the register can render exactly what this person may do.
    'sales.tender.cash',
    'sales.tender.card',
    'sales.tender.vodafone_cash',
    'sales.tender.orange_cash',
    'sales.tender.etisalat_cash',
    'sales.tender.we_pay',
    'sales.tender.instapay',
    'sales.tender.bank_transfer',
    'sales.tender.store_credit',
    'sales.line.remove',
    'sales.stock_count.perform',
    'printing.receipt.print',
    'printing.invoice.print',
    'printing.return.print',
    'catalog.view',
    'catalog.create',
    'catalog.edit',
    'catalog.category.manage',
    'subscription.view',
  ],
  'Inventory Manager': [
    'inventory.view',
    'inventory.adjust',
    'catalog.view',
    'catalog.edit',
    'warehouse.view',
    'reports.view.inventory',
    'sync.status.view',
    'subscription.view',
  ],
  'Warehouse Employee': [
    'warehouse.view',
    'inventory.view',
    'inventory.adjust',
    'sync.status.view',
  ],
  'Purchasing Officer': [
    'purchasing.po.create',
    'purchasing.po.approve',
    'purchasing.supplier.view',
    'inventory.view',
    'reports.view.purchasing',
    'subscription.view',
  ],
  'Sales Employee': ['sales.create', 'sales.view', 'customers.view', 'payments.tender.record'],
  Accountant: [
    'reports.view.financial',
    'subscription.view',
    'sales.view',
    'customers.view',
    'accounting.view',
    'accounting.voucher.post',
    'accounting.chart.manage',
  ],
  'Financial Manager': [
    'reports.view.financial',
    'accounting.view',
    'accounting.voucher.post',
    'accounting.voucher.reverse',
    'accounting.chart.manage',
    'reports.export',
    'printing.report.print',
    'subscription.view',
    'sales.view',
    'customers.view',
  ],
  Auditor: ['audit.view', 'reports.view.financial', 'reports.view.sales', 'reports.view.inventory'],
  'Customer Service': ['customers.view', 'customers.create', 'customers.edit', 'sales.view'],
  'Marketing Employee': ['customers.view', 'customers.loyalty.redeem', 'promotions.view'],
  'Delivery Employee': ['sales.view', 'customers.view', 'warehouse.view'],
  'Technical Support': [
    'devices.view',
    'devices.manage',
    'security.encryption_status.view',
    'sync.status.view',
  ],
  'Read-only User': [
    'catalog.view',
    'inventory.view',
    'sales.view',
    'customers.view',
    'reports.view.sales',
    'reports.view.financial',
    'reports.view.inventory',
    'subscription.view',
    'sync.status.view',
    'audit.view',
  ],
} as const;

export type SystemRoleName = keyof typeof SYSTEM_ROLE_PERMISSION_MATRIX;
export type PermissionCode = (typeof ALL_PERMISSION_CODES)[number];

export function canAccessPermission(roleName: string, permissionCode: string): boolean {
  const normalizedRole = roleName as SystemRoleName;
  const permissions = SYSTEM_ROLE_PERMISSION_MATRIX[normalizedRole];
  if (!permissions) {
    return false;
  }

  return permissions.some((code: PermissionCode) => code === (permissionCode as PermissionCode));
}
