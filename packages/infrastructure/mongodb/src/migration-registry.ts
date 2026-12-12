/**
 * The explicit migration order.
 *
 * The runner used to sort the migrations directory alphabetically and call that
 * the order. That works until it does not: two files sharing a numeric prefix
 * are then ordered by whatever the rest of the filename happens to sort as, and
 * nobody ever chose that. This list is that decision, made once, in code.
 *
 * Rules for changing it:
 *  - Never rename a file that has shipped. The filename is the applied-history
 *    key in the `_migrations` collection; renaming makes a database that already
 *    ran it believe it has not, and re-run it. Fix the order here instead.
 *  - Append new migrations; do not insert them in the middle. Inserting changes
 *    the order for a database that has not caught up yet.
 *  - A duplicate number is only allowed if both entries are listed in
 *    DUPLICATE_NUMBER_PAIRS with a reason, and migration-registry.test.ts fails
 *    on any other duplicate.
 */

export interface MigrationOrderEntry {
  /** Filename without the .ts/.js extension, as it appears on disk. */
  readonly name: string;
  /** Why this entry sits where it does, when that is not obvious. */
  readonly note?: string;
}

/**
 * Numeric prefixes that are deliberately shared by two files.
 *
 * Renaming either would make an already-migrated database re-run it, which is a
 * data risk on a live POS, so the pair stays and the safety is recorded here
 * instead. Both pairs are safe to run in either order because they touch
 * disjoint collections:
 *
 *  - 005_hlc_sync_fields touches categories, units and sync_outbox.
 *    005_inventory_schema touches warehouses, batches, stock_movement_events,
 *    stock_items, stock_transfers and stock_transfer_lines. No overlap.
 *  - 010_discounts_taxes_price_changes_schema touches discount_rules, coupons,
 *    coupon_usages, tax_rules and price_changes. 010_payments_schema touches
 *    payment_methods, payment_transactions and payment_provider_registry. No
 *    overlap.
 */
export const DUPLICATE_NUMBER_PAIRS: ReadonlyArray<{
  readonly prefix: string;
  readonly names: readonly string[];
  readonly reason: string;
}> = [
  {
    prefix: '005',
    names: ['005_hlc_sync_fields', '005_inventory_schema'],
    reason:
      'Disjoint collections: HLC fields for categories/units/sync_outbox versus the inventory schema. Order between them is irrelevant.',
  },
  {
    prefix: '010',
    names: ['010_discounts_taxes_price_changes_schema', '010_payments_schema'],
    reason:
      'Disjoint collections: discounts/coupons/taxes/price changes versus payments. Order between them is irrelevant.',
  },
];

/**
 * Applied order. Matches the alphabetical order the runner used before this list
 * existed, so introducing it changes no behaviour for any existing database.
 */
export const MIGRATION_ORDER: readonly MigrationOrderEntry[] = [
  { name: '001_initial_schema' },
  { name: '002_auth_schema' },
  { name: '002b_subscription_schema' },
  { name: '002c_platform_admin_schema' },
  { name: '002d_platform_admin_schema_update' },
  { name: '003_products_schema' },
  { name: '004_categories_units_schema' },
  {
    name: '005_hlc_sync_fields',
    note: 'Shares the 005 prefix with 005_inventory_schema; disjoint collections, see DUPLICATE_NUMBER_PAIRS.',
  },
  {
    name: '005_inventory_schema',
    note: 'Shares the 005 prefix with 005_hlc_sync_fields; disjoint collections, see DUPLICATE_NUMBER_PAIRS.',
  },
  { name: '006_purchases_schema' },
  { name: '007_sales_schema' },
  { name: '008_customers_schema' },
  { name: '009_suppliers_schema' },
  {
    name: '010_discounts_taxes_price_changes_schema',
    note: 'Shares the 010 prefix with 010_payments_schema; disjoint collections, see DUPLICATE_NUMBER_PAIRS.',
  },
  {
    name: '010_payments_schema',
    note: 'Shares the 010 prefix with 010_discounts_taxes_price_changes_schema; disjoint collections, see DUPLICATE_NUMBER_PAIRS.',
  },
  { name: '012_sync_schema', note: '011 is unused; the number is not reused, see the numbering gaps below.' },
  { name: '013_reports_schema' },
  { name: '014_notifications_schema' },
  { name: '015_ai_schema' },
  { name: '017_backup_queue_schema', note: '016 is unused; the number is not reused.' },
  {
    name: '018_ai_recommendations_schema',
    note: 'First migration above the original set; creates ai_recommendations.',
  },
  {
    name: '019_stock_items_warehouse_index',
    note: 'Phase 19 index audit: stock_items lookup by warehouse_id, which every earlier index left uncovered.',
  },
  {
    name: '020_stock_movement_created_at_index',
    note: 'Phase 19 index audit: the stock-movement report filters created_at, not occurred_at.',
  },
  {
    name: '021_sync_inbox_backlog_index',
    note: 'Phase 19 index audit: pending backlog scan, plus the source_device_id index the device_id one should have been.',
  },
  {
    name: '022_stock_movement_occurred_at_property',
    note: 'Declares occurred_at in the stock_movement_events validator; 005 required it but forbade it, so no sale could be recorded on a fresh database.',
  },
  {
    name: '023_shift_summary_rollup',
    note: 'Shift-scoped reporting: the shift summary read model, keyed by company, branch, shift session and cashier.',
  },
  {
    name: '024_refresh_tokens_schema',
    note: 'Refresh tokens are stored by hash so a session can be ended and a revoked device cannot refresh.',
  },
  {
    name: '025_offline_pin_lockout',
    note: 'Offline PIN sign-in: the hash lives on the user, with failed attempts and a lockout expiry that survives a restart.',
  },
  {
    name: '026_licensing_schema',
    note: 'Licensing: the licenses collection, a unique license number and one active license per company.',
  },
  {
    name: '027_platform_admin_clients_schema',
    note: 'Master panel client controls: declares pos_limits on companies, and widens platform_admin_actions to the target/snapshot columns the append-only repository writes.',
  },
  {
    name: '028_sales_cash_change',
    note: 'A cash sale can be tendered above the total, so orders record what was tendered and the change given.',
  },
  {
    name: '029_license_delivery_fields',
    note: 'Licensing: records the last time a client fetched its license and which license it got.',
  },
  {
    name: '030_tenant_identity_schema',
    note: 'Tenant identity: a unique slug on companies with a backfill for existing tenants, and the receipt settings row the Owner edits.',
  },
  {
    name: '031_zatca_e_invoicing_schema',
    note: 'ZATCA storage: per-branch settings, certificates, signing keys, the invoice queue and the per-branch counter.',
  },
  {
    name: '032_zero_total_sale',
    note: 'A giveaway is a real sale: orders.grand_total may be zero so a zero-value sale with stock and a receipt can be recorded.',
  },
  {
    name: '040_product_image_url',
    note: 'An item picture: declares products.image_url, which the products validator would otherwise refuse. Numbered from 040 by agreement, above the block of numbers already taken by lanes in flight.',
  },
  {
    name: '041_tax_exemption_schema',
    note: 'Tax exemption: the settings collection (platform grant, tenant value, branch override), products.tax_exemption, and the treatment each order line recorded. Renumbered from 029, which licensing had already taken.',
  },
  {
    name: '042_sales_line_item_snapshot',
    note: 'Sales: backfills the item name and SKU onto existing order and return lines from the catalogue, where the variant still exists. Renumbered from 032, which zero-total sales had taken.',
  },
  {
    name: '043_print_template',
    note: 'The invoice layout an owner edits: companies.print_template, with a revision so two editors cannot overwrite each other. Renumbered from 041, which the tax exemption had taken.',
  },
  {
    name: '044_settings_and_sale_overrides_schema',
    note: 'One settings table with platform/company/branch layers, plus the append-only record of every price and quantity override. Renumbered from 031, which ZATCA storage had taken.',
  },
  {
    name: '045_credit_ledger_due_date',
    note: 'Declares credit_ledger_entries.due_date so a charge on account can say when it is due; 008 forbade undeclared properties.',
  },
  {
    name: '046_quotes_schema',
    note: 'Creates quotes with its own number series, so a quote is never part of the invoice series and never in a takings report.',
  },
  {
    name: '047_refresh_token_tenant_slug',
    note: 'Declares refresh_tokens.tenant_slug, which the repository has always written; 024 forbade undeclared properties, so the first tenant sign-in failed validation.',
  },
  {
    name: '048_audit_snapshot_nullable',
    note: 'Allows audit_entries.before_json/after_json to be null: a login has no before-state, and 001 declared both as strings, so every login failed its audit write.',
  },
  {
    name: '049_product_localized_name',
    note: 'products.name accepts the localized { ar, en } object the catalog writes, and product_type is declared; 003 declared name as a string and refused undeclared fields, so creating a product failed.',
  },
  {
    name: '050_barcode_partial_unique',
    note: 'The barcode index becomes partial instead of sparse: a compound sparse index still indexes a document that has company_id, so the first product without a barcode blocked every later one with E11000.',
  },
  {
    name: '051_line_item_snapshot_fields',
    note: 'Declares order_lines/return_lines product_name and sku, which 042 backfills and the sale writes; 007 refused undeclared properties, so every sale failed on its lines.',
  },
  {
    name: '052_order_invoice_number',
    note: 'Declares orders.invoice_number, the number from the shop series the customer reads; the printed document showed the order UUID where it goes.',
  },
  {
    name: '053_customer_tax_identity',
    note: 'Declares customers.tax_identity, the registered buyer identity a standard tax invoice names the buyer by.',
  },
  {
    name: '054_order_buyer_identity',
    note: 'Declares orders.invoice_kind and orders.buyer, so a sale keeps the document type it was issued as and the buyer as they stood at issue.',
  },
  {
    name: '055_company_country_and_order_customer_name',
    note: 'Declares companies.country_code (the market whose tax rules apply) and orders.customer_name (the name the sale recorded, for a simplified invoice).',
  },
  {
    name: '056_supplier_cash_and_archive',
    note: 'Gives every company the cash supplier a purchase falls back to, and suppliers is_cash/is_archived/archived_at; the validator also stops refusing a null email and an empty phone, so a supplier without one could not be saved.',
  },
  {
    name: '057_accounting_schema',
    note: 'The books: accounts (the chart of accounts), journal_entries (append-only double entry), vouchers (سندات قبض وصرف), expense_categories, and the counters that hand out entry and voucher numbers.',
  },
  {
    name: '058_company_enabled_tender_types',
    note: "Declares companies.enabled_tender_types, the payment methods the platform lets a client offer, and gives every existing company cash and card so a shop that was taking money before the field existed keeps taking it.",
  },
  {
    name: '059_catalog_product_unit_factor',
    note: 'Widens product_units.conversion_factor_to_base from int to int-or-double, so a product unit can be half a kilo or a gram; the floor stays above zero.',
  },
  {
    name: '060_customer_credit_terms',
    note: 'Declares customers.credit_terms_days, the terms a shop gave a customer, so a charge due date comes from the agreement instead of being null; an existing customer reads as zero, which is cash terms.',
  },
  {
    name: '061_decimal_quantities',
    note: 'Widens every stored quantity - order lines, return lines, stock movements, stock items, batches, valuation snapshots - from int to int-or-double, so a butcher can sell 1.25 kg and a fuel station 12.480 litres; without it a weighed sale fails after the money is taken.',
  },
  {
    name: '062_customer_nullable_contact_fields',
    note: 'Makes customers.email and customers.notes nullable, because the aggregate stores null and the validator refused it, so recording a walk-in customer failed at the counter.',
  },
  {
    name: '063_decimal_purchasing_quantities',
    note: 'Widens the buying side - purchase order lines, goods receipt lines, discrepancies and stock transfer lines - from int to int-or-double, so a butcher can buy the 10.5 kg he sells.',
  },
  {
    name: '064_journal_source_types',
    note: 'Widens journal_entries.source_type from the five values 057 declared to every source type the code posts, including the delivery note and the invoice that follows it.',
  },
  {
    name: '065_delivery_notes',
    note: 'The delivery note: goods that leave the shop before the invoice, with the cost they left at, so the invoice can clear exactly that from 118.',
  },
  {
    name: '066_order_cashier_name',
    note: 'Declares orders.cashier_name, who rang a sale up, snapshotted at the sale so a reprint after a rename still shows the name it was issued under.',
  },
  {
    name: '066_restaurant_floor_and_tickets',
    note: 'The dining room: tables with seats and a zone, and the ticket that holds a table open before it becomes a sale.',
  },
  {
    name: '067_order_table_on_the_bill',
    note: 'Declares orders.table_id and orders.table_name, so a table is on the sale and on the paper it prints.',
  },
  {
    name: '068_one_open_ticket_per_table',
    note: 'A partial unique index on the open ticket of a table, so two tablets cannot open two bills for one table.',
  },
];

/**
 * The ordering prefix of a migration name, e.g. "005" from "005_inventory_schema"
 * or "002c" from "002c_platform_admin_schema".
 *
 * The trailing letter counts as part of the prefix: 002, 002b, 002c and 002d are
 * four distinct migrations, not four files sharing the number 002.
 */
export function migrationPrefix(name: string): string {
  const match = /^(\d+[a-z]?)/.exec(name);
  return match ? match[1] : '';
}

/** Position of a migration in the applied order, or -1 when it is not registered. */
export function migrationIndex(name: string): number {
  return MIGRATION_ORDER.findIndex((entry) => entry.name === name);
}

/**
 * Orders migration names by the registry. Anything unregistered sorts after the
 * registered entries, alphabetically, so a newly added file still runs even
 * before someone registers it; the test is what stops that from shipping
 * silently.
 */
export function orderMigrations(names: readonly string[]): string[] {
  return [...names].sort((a, b) => {
    const indexA = migrationIndex(a);
    const indexB = migrationIndex(b);
    if (indexA === -1 && indexB === -1) return a.localeCompare(b);
    if (indexA === -1) return 1;
    if (indexB === -1) return -1;
    return indexA - indexB;
  });
}
