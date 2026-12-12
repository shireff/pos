# Index Inventory and Query-Path Audit

**Phase:** 19 — Performance Optimization (`plan/phase-19-performance-optimization/TODO.md`, "Database Index Audit").
**Status:** static audit complete; live verification items are listed as blocked in §7.
**Owner of the definitions:** `packages/infrastructure/mongodb/migrations/*` (outside this phase's benchmark lane — this document describes them, it does not change them).

---

## 1. What this document is, and what it is not

This is the index inventory the phase asks for: every index the codebase declares, which
query path each one serves, and where a query has no index behind it.

It is **not** a query-plan report. No MongoDB instance was available while it was produced, so
nothing here was confirmed with `explain("executionStats")`, `db.collection.getIndexes()` or the
database profiler. Every coverage verdict below comes from reading the declared index and the
repository query side by side, and each row cites both.

---

## 2. How the inventory was produced

The index definitions live in the migration files, in two shapes:

- `COLLECTIONS` entries: `{ name: '<collection>', schema: {...}, indexes: [ { key, options } ] }`
- direct calls: `db.collection('<name>').createIndex({...}, {...})`

A script walked every file in `packages/infrastructure/mongodb/migrations/`, extracted each
`key`/`options` pair with the collection it belongs to, and recorded the file and line. The
extractor was a working aid for this audit and is not committed, because a one-off parse of the
migrations should not become code the repository has to maintain. The method is small enough to
repeat by hand: for every `COLLECTIONS` entry take the `indexes` array that follows its `name`,
and for every `db.collection('<name>').createIndex(...)` call take its key and options. The table
in §4 is the output, and every row can be checked against the migration line it cites.

**Totals:** 127 index declarations, 120 distinct indexes, 71 collections. The seven repeats are
the same index re-declared by a later migration (`permissions`, `subscriptions`, `license_keys`,
`devices`, `platform_admins`, `platform_admin_actions`, `warehouses`). `createIndex` is
idempotent, so re-declaring is harmless; it is only noise in the migration history.

---

## 3. The three indexes the phase asks for

| Phase requirement | Status |
| --- | --- |
| `daily_sales_rollup` compound index `(companyId, branchId, date)` | **Present** — `{company_id: 1, branch_id: 1, date: 1}`, unique, `013_reports_schema.ts:107` |
| `monthly_sales_rollup` compound index `(companyId, branchId, year, month)` | **Present** — `{company_id: 1, branch_id: 1, year: 1, month: 1}`, unique, `013_reports_schema.ts:114` |
| `stock_items` index `(companyId, warehouseId, quantityOnHand)` for reorder filters | **Not present, and it would not help** — see finding F2 in §6 |

Three migrations were added after this audit to close the gaps it found, and they are additive:
`019_stock_items_warehouse_index.ts` (F1), `020_stock_movement_created_at_index.ts` (F3) and
`021_sync_inbox_backlog_index.ts` (F4). Each finding in §6 records what is still open after them.
The table in §4 still describes the indexes the pre-existing migrations declare; the three new
indexes are not added to it, because a reader checking a migration line should find the migration
that declares it, and these three are the files named here.

---

## 4. Full index inventory

Every index declared in `packages/infrastructure/mongodb/migrations/`, sorted by collection.

| Collection | Key | Options | Declared in |
| --- | --- | --- | --- |
| `_backup_manifests` | `{company_id: 1, created_at: -1}` | — | `017_backup_queue_schema.ts:61` |
| `_backup_manifests` | `{company_id: 1, deleted: 1}` | — | `017_backup_queue_schema.ts:62` |
| `_backup_queue` | `{enqueued_at: 1}` | — | `017_backup_queue_schema.ts:69` |
| `ai_anomalies` | `{companyId: 1, anomalyType: 1, generatedAt: -1}` | — | `015_ai_schema.ts:41` |
| `ai_anomalies` | `{companyId: 1, branchId: 1, generatedAt: -1}` | — | `015_ai_schema.ts:42` |
| `ai_health_score_snapshots` | `{companyId: 1, branchId: 1, generatedAt: -1}` | — | `015_ai_schema.ts:50` |
| `ai_health_score_snapshots` | `{companyId: 1, generatedAt: -1}` | — | `015_ai_schema.ts:49` |
| `ai_insight_feedback` | `{actingUserId: 1, occurredAt: -1}` | — | `015_ai_schema.ts:58` |
| `ai_insight_feedback` | `{insightId: 1, occurredAt: -1}` | — | `015_ai_schema.ts:57` |
| `ai_predictions` | `{companyId: 1, branchId: 1, generatedAt: -1}` | — | `015_ai_schema.ts:33` |
| `ai_predictions` | `{companyId: 1, insightType: 1, generatedAt: -1}` | — | `015_ai_schema.ts:32` |
| `ai_predictions` | `{validUntil: 1}` | `{ expireAfterSeconds: 0 }` | `015_ai_schema.ts:34` |
| `applied_events_cache` | `{company_id: 1, device_id: 1, event_id: 1}` | `{ unique: true }` | `012_sync_schema.ts:145` |
| `batches` | `{company_id: 1, batch_number: 1}` | `{ unique: true }` | `005_inventory_schema.ts:59` |
| `batches` | `{company_id: 1, product_id: 1, variant_id: 1, warehouse_id: 1}` | — | `005_inventory_schema.ts:57` |
| `batches` | `{company_id: 1, warehouse_id: 1, expiry_date: 1}` | — | `005_inventory_schema.ts:58` |
| `branches` | `{company_id: 1}` | — | `002_auth_schema.ts:47` |
| `branches` | `{company_id: 1, name: 1}` | `{ unique: true }` | `002_auth_schema.ts:46` |
| `bundle_components` | `{bundle_product_id: 1}` | — | `003_products_schema.ts:104` |
| `bundle_components` | `{component_product_id: 1}` | — | `003_products_schema.ts:105` |
| `categories` | `{company_id: 1, parent_id: 1}` | — | `004_categories_units_schema.ts:32` |
| `categories` | `{company_id: 1, path: 1}` | — | `004_categories_units_schema.ts:33` |
| `companies` | `{name: 1}` | `{ unique: true }` | `002_auth_schema.ts:27` |
| `coupon_usages` | `{coupon_id: 1, order_id: 1}` | `{ unique: true }` | `010_discounts_taxes_price_changes_schema.ts:82` |
| `coupons` | `{company_id: 1, code: 1}` | `{ unique: true }` | `010_discounts_taxes_price_changes_schema.ts:61` |
| `coupons` | `{company_id: 1, expires_at: 1}` | — | `010_discounts_taxes_price_changes_schema.ts:62` |
| `credit_ledger_entries` | `{customer_id: 1, occurred_at: 1}` | — | `008_customers_schema.ts:106` |
| `customer_loyalty_snapshot` | `{company_id: 1, customer_id: 1, snapshot_date: 1}` | `{ unique: true }` | `013_reports_schema.ts:135` |
| `customers` | `{company_id: 1, loyalty_code: 1}` | `{ unique: true }` | `008_customers_schema.ts:40` |
| `customers` | `{company_id: 1, phone: 1}` | `{ unique: true }` | `008_customers_schema.ts:39` |
| `daily_sales_rollup` | `{company_id: 1, branch_id: 1, date: 1}` | `{ unique: true }` | `013_reports_schema.ts:107` |
| `devices` | `{company_id: 1, device_fingerprint: 1}` | `{ unique: true, name: 'company_device_fingerprint' }` | `001_initial_schema.ts:340` |
| `discount_rules` | `{company_id: 1, is_active: 1, type: 1}` | — | `010_discounts_taxes_price_changes_schema.ts:35` |
| `employee_performance_snapshot` | `{company_id: 1, branch_id: 1, employee_id: 1, date: 1}` | `{ unique: true }` | `013_reports_schema.ts:128` |
| `goods_receipt_discrepancies` | `{goods_receipt_id: 1}` | — | `006_purchases_schema.ts:185` |
| `goods_receipt_lines` | `{goods_receipt_id: 1}` | — | `006_purchases_schema.ts:155` |
| `goods_receipts` | `{company_id: 1, purchase_order_id: 1}` | — | `006_purchases_schema.ts:118` |
| `goods_receipts` | `{purchase_order_id: 1}` | — | `006_purchases_schema.ts:119` |
| `inventory_valuation_snapshot` | `{company_id: 1, warehouse_id: 1, product_id: 1, snapshot_date: 1}` | — | `013_reports_schema.ts:121` |
| `license_keys` | `{company_id: 1, key: 1}` | `{ unique: true }` | `001_initial_schema.ts:339` |
| `loyalty_accounts` | `{company_id: 1, customer_id: 1}` | `{ unique: true }` | `008_customers_schema.ts:60` |
| `loyalty_events` | `{customer_id: 1, occurred_at: 1}` | — | `008_customers_schema.ts:82` |
| `monthly_sales_rollup` | `{company_id: 1, branch_id: 1, year: 1, month: 1}` | `{ unique: true }` | `013_reports_schema.ts:114` |
| `notification_digests` | `{company_id: 1, recipient_user_id: 1, frequency: 1, period_end: -1}` | — | `014_notifications_schema.ts:59` |
| `notification_preferences` | `{user_id: 1, category: 1, channel: 1}` | `{ unique: true }` | `014_notifications_schema.ts:41` |
| `notification_rate_limits` | `{user_id: 1, category: 1, window_starts_at: 1}` | — | `014_notifications_schema.ts:52` |
| `notification_rate_limits` | `{window_ends_at: 1}` | `{ expireAfterSeconds: 0 }` | `014_notifications_schema.ts:51` |
| `notifications` | `{company_id: 1, recipient_user_id: 1, created_at: -1}` | — | `014_notifications_schema.ts:33` |
| `notifications` | `{company_id: 1, recipient_user_id: 1, is_read: 1, created_at: -1}` | — | `014_notifications_schema.ts:32` |
| `order_lines` | `{order_id: 1}` | — | `007_sales_schema.ts:102` |
| `orders` | `{branch_id: 1, created_at: -1}` | — | `001_initial_schema.ts:347` |
| `orders` | `{company_id: 1, branch_id: 1, status: 1, created_at: 1}` | — | `007_sales_schema.ts:69` |
| `orders` | `{company_id: 1, client_txn_id: 1}` | `{ unique: true }` | `007_sales_schema.ts:70` |
| `payment_methods` | `{company_id: 1, tender_type: 1}` | `{ unique: true }` | `010_payments_schema.ts:49` |
| `payment_provider_registry` | `{company_id: 1, provider_name: 1}` | `{ unique: true }` | `010_payments_schema.ts:103` |
| `payment_transactions` | `{company_id: 1, created_at: 1}` | — | `010_payments_schema.ts:81` |
| `payment_transactions` | `{company_id: 1, tender_type: 1, status: 1}` | — | `010_payments_schema.ts:82` |
| `payment_transactions` | `{order_id: 1}` | — | `010_payments_schema.ts:80` |
| `payments` | `{company_id: 1, created_at: 1}` | — | `007_sales_schema.ts:123` |
| `payments` | `{order_id: 1}` | — | `007_sales_schema.ts:122` |
| `permissions` | `{company_id: 1, code: 1}` | `{ unique: true }` | `001_initial_schema.ts:334` |
| `platform_admin_actions` | `{admin_id: 1, created_at: -1}` | — | `001_initial_schema.ts:345` |
| `platform_admins` | `{email: 1}` | `{ unique: true }` | `001_initial_schema.ts:344` |
| `price_changes` | `{company_id: 1, product_id: 1, status: 1}` | — | `010_discounts_taxes_price_changes_schema.ts:135` |
| `product_units` | `{product_id: 1, unit_name: 1}` | `{ unique: true }` | `003_products_schema.ts:86` |
| `product_variants` | `{barcode: 1}` | `{ unique: true, sparse: true }` | `003_products_schema.ts:65` |
| `product_variants` | `{product_id: 1}` | — | `003_products_schema.ts:63` |
| `product_variants` | `{sku: 1}` | `{ unique: true, sparse: true }` | `003_products_schema.ts:64` |
| `products` | `{category_id: 1}` | — | `003_products_schema.ts:38` |
| `products` | `{company_id: 1}` | — | `001_initial_schema.ts:346` |
| `products` | `{company_id: 1, barcode: 1}` | `{ unique: true, sparse: true }` | `003_products_schema.ts:36` |
| `products` | `{company_id: 1, sku: 1}` | `{ unique: true }` | `003_products_schema.ts:35` |
| `products` | `{company_id: 1, status: 1}` | — | `003_products_schema.ts:37` |
| `purchase_order_lines` | `{purchase_order_id: 1}` | — | `006_purchases_schema.ts:90` |
| `purchase_orders` | `{company_id: 1, status: 1, created_at: 1}` | — | `006_purchases_schema.ts:54` |
| `purchase_orders` | `{company_id: 1, supplier_id: 1}` | — | `006_purchases_schema.ts:55` |
| `return_lines` | `{return_id: 1}` | — | `007_sales_schema.ts:185` |
| `returns` | `{company_id: 1, status: 1, created_at: 1}` | — | `007_sales_schema.ts:158` |
| `returns` | `{original_order_id: 1}` | — | `007_sales_schema.ts:157` |
| `role_permissions` | `{role_id: 1, permission_id: 1}` | `{ unique: true }` | `002_auth_schema.ts:148` |
| `roles` | `{company_id: 1, name: 1}` | — | `001_initial_schema.ts:335` |
| `roles` | `{company_id: 1, name: 1}` | `{ unique: true }` | `002_auth_schema.ts:112` |
| `shift_sessions` | `{company_id: 1, branch_id: 1, cashier_id: 1, status: 1}` | — | `007_sales_schema.ts:208` |
| `stock_items` | `{company_id: 1, product_id: 1}` | — | `005_inventory_schema.ts:121` |
| `stock_items` | `{company_id: 1, product_id: 1, variant_id: 1, warehouse_id: 1}` | `{ unique: true }` | `005_inventory_schema.ts:119` |
| `stock_items` | `{company_id: 1, warehouse_id: 1}` | — | `005_inventory_schema.ts:120` |
| `stock_movement_events` | `{company_id: 1, product_id: 1, warehouse_id: 1}` | — | `005_inventory_schema.ts:89` |
| `stock_movement_events` | `{company_id: 1, reference_type: 1, reference_id: 1}` | — | `005_inventory_schema.ts:91` |
| `stock_movement_events` | `{company_id: 1, warehouse_id: 1, occurred_at: 1}` | — | `005_inventory_schema.ts:90` |
| `stock_movement_events` | `{warehouse_id: 1, product_variant_id: 1, sequence_no: 1}` | — | `001_initial_schema.ts:348` |
| `stock_transfer_lines` | `{company_id: 1}` | — | `005_inventory_schema.ts:179` |
| `stock_transfer_lines` | `{transfer_id: 1}` | — | `005_inventory_schema.ts:178` |
| `stock_transfers` | `{company_id: 1, from_warehouse_id: 1}` | — | `005_inventory_schema.ts:153` |
| `stock_transfers` | `{company_id: 1, status: 1, created_at: 1}` | — | `005_inventory_schema.ts:152` |
| `stock_transfers` | `{company_id: 1, to_warehouse_id: 1}` | — | `005_inventory_schema.ts:154` |
| `subscription_plans` | `{code: 1}` | `{ unique: true }` | `002b_subscription_schema.ts:56` |
| `subscription_plans` | `{company_id: 1, tier: 1}` | — | `001_initial_schema.ts:338` |
| `subscriptions` | `{company_id: 1}` | `{ unique: true }` | `001_initial_schema.ts:337` |
| `subscriptions` | `{trial_ends_at: 1}` | — | `002b_subscription_schema.ts:33` |
| `supplier_invoices` | `{company_id: 1, purchase_order_id: 1}` | — | `006_purchases_schema.ts:224` |
| `supplier_invoices` | `{company_id: 1, supplier_id: 1}` | — | `006_purchases_schema.ts:225` |
| `supplier_ledger_entries` | `{supplier_id: 1, occurred_at: 1}` | — | `009_suppliers_schema.ts:75` |
| `supplier_price_history` | `{supplier_id: 1, product_id: 1, recorded_at: 1}` | — | `009_suppliers_schema.ts:98` |
| `suppliers` | `{company_id: 1, is_active: 1}` | — | `009_suppliers_schema.ts:52` |
| `sync_conflicts` | `{company_id: 1, entity_type: 1, entity_id: 1, status: 1}` | — | `012_sync_schema.ts:140` |
| `sync_inbox` | `{company_id: 1, device_id: 1, status: 1, received_at: 1}` | — | `012_sync_schema.ts:132` |
| `sync_inbox` | `{event_id: 1}` | `{ unique: true }` | `012_sync_schema.ts:133` |
| `sync_outbox` | `{company_id: 1, device_id: 1, status: 1, created_at: 1}` | — | `012_sync_schema.ts:124` |
| `sync_outbox` | `{device_id: 1, sent_at: 1}` | `{ sparse: true, name: 'pending_outbox' }` | `001_initial_schema.ts:351` |
| `sync_outbox` | `{event_id: 1}` | `{ unique: true }` | `012_sync_schema.ts:125` |
| `tax_rules` | `{company_id: 1, priority: 1}` | — | `010_discounts_taxes_price_changes_schema.ts:108` |
| `units` | `{company_id: 1, abbreviation: 1}` | `{ unique: true }` | `004_categories_units_schema.ts:61` |
| `user_branch_roles` | `{user_id: 1, branch_id: 1}` | — | `001_initial_schema.ts:336` |
| `user_branch_roles` | `{user_id: 1, branch_id: 1, role_id: 1}` | `{ unique: true }` | `002_auth_schema.ts:164` |
| `users` | `{company_id: 1}` | — | `001_initial_schema.ts:333` |
| `users` | `{company_id: 1, email: 1}` | `{ unique: true, sparse: true }` | `002_auth_schema.ts:90` |
| `users` | `{company_id: 1, phone: 1}` | `{ sparse: true }` | `002_auth_schema.ts:91` |
| `warehouses` | `{branch_id: 1}` | — | `005_inventory_schema.ts:30` |
| `warehouses` | `{company_id: 1}` | — | `005_inventory_schema.ts:28` |
| `warehouses` | `{company_id: 1, name: 1}` | `{ unique: true }` | `002_auth_schema.ts:67` |

---

## 5. Query-path coverage

Query shapes were read from the repositories that run them. "Covered" means the query's
equality fields form a prefix of a declared compound index; a query whose first field is not
the index's first field cannot use that index.

| # | Path | Query filter | Index it can use | Verdict |
| --- | --- | --- | --- | --- |
| A | POS sale — idempotency (`MongoOrderRepository.findByClientTxnId`, `sales-order.repository.ts:18`) | `{client_txn_id, company_id}` | `orders {company_id, client_txn_id}` unique (`007_sales_schema.ts:70`) | Covered |
| B | POS sale — per-line stock read (`MongoStockItemRepository.findByWarehouseAndProduct`, `repositories/index.ts:144`) | `{warehouse_id, product_id[, variant_id][, batch_id]}` | none: every `stock_items` index leads with `company_id` (`005_inventory_schema.ts:119-121`) | **Not covered** (finding F1) |
| C | POS sale — stock item write (`repositories/index.ts:251`) | `updateOne({_id})` | `_id` | Covered |
| D | POS sale — stock movement append (`repositories/index.ts:11`) | `insertOne` | n/a (write) | Covered |
| E | POS sale — tax rules (`MongoTaxRuleRepository.findByCompany`) | `{company_id, is_active}` | `tax_rules {company_id, priority}` prefix (`010_discounts_taxes_price_changes_schema.ts:108`) | Covered on `company_id`; `is_active` filtered from the index scan |
| F | Inventory list by warehouse (`MongoStockItemRepository.findByWarehouse`, `repositories/index.ts:176`) | `{warehouse_id, is_deleted}` | none (no `warehouse_id`-leading index) | **Not covered** (finding F1) |
| G | Inventory reorder list (`findBelowReorderPoint`, `repositories/index.ts:222`) | `{company_id, is_deleted}` then filtered in JS | `stock_items {company_id, ...}` prefix | Fetch covered; **predicate cannot be indexed** (finding F2) |
| H | Report — daily sales (`MongoDailySalesRollupRepository`, `application/reports/src/ports/index.ts`) | `{company_id, branch_id, date}` / date range | `daily_sales_rollup {company_id, branch_id, date}` (`013_reports_schema.ts:107`) | Covered |
| I | Report — profit & loss (`MongoMonthlySalesRollupRepository`) | `{company_id, branch_id, year, month}` | `monthly_sales_rollup {company_id, branch_id, year, month}` (`013_reports_schema.ts:114`) | Covered |
| J | Report — orders in range (`MongoReportOrderRepository`) | `{company_id, branch_id, status, created_at: range}` | `orders {company_id, branch_id, status, created_at}` (`007_sales_schema.ts:69`) | Covered |
| K | Report — payments in range (`MongoReportPaymentTransactionRepository`) | `{company_id, created_at: range}` | `payments {company_id, created_at}` (`010_payments_schema.ts:124`) | Covered |
| L | Report — stock movements in range (`MongoReportStockMovementRepository`) | `{company_id, warehouse_id, created_at: range}` | declared index is on `occurred_at`, not `created_at` (`005_inventory_schema.ts:91`) | **Not covered** (finding F3) |
| M | Report — shift sessions in range (`MongoReportShiftRepository`) | `{company_id, branch_id, opened_at: range}` | `shift_sessions {company_id, branch_id, cashier_id, status}` prefix (`007_sales_schema.ts:208`) | Partially covered: company+branch bound the scan, `opened_at` is not ordered by the index |
| N | Sync backlog — pending inbox (`MongoInboxRepository.getPending`, `infrastructure/sync/src/inbox.repository.ts:64`) | `{status: 'pending'}` sorted by `received_at` | `sync_inbox {company_id, device_id, status, received_at}` leads with `company_id` | **Not covered** (finding F4) |
| O | Sync outbox — pending per device (`outbox.repository.ts:64`) | `{device_id, status}` sorted by `created_at` | `sync_outbox {company_id, device_id, status, created_at}` leads with `company_id`; the sparse `{device_id, sent_at}` index from `001_initial_schema.ts:351` can serve the `device_id` equality | Partially covered: device prefix only, sort not served |
| P | Auth — login by email/phone (`users`) | `{company_id, email}` / `{company_id, phone}` | `users {company_id, email}` unique, `{company_id, phone}` sparse (`002_auth_schema.ts:91-92`) | Covered |

---

## 6. Findings

Each finding names the evidence and what it would take to fix. None of them are changed by this
phase's benchmark lane: the index definitions live in `packages/infrastructure/mongodb/migrations/`
and the queries in `packages/infrastructure/mongodb/repositories/`, both outside it.

**F1 — `stock_items` has no `warehouse_id`-leading index, so the POS sale's per-line stock read and the warehouse inventory list cannot use an index.**
`findByWarehouseAndProduct` (`repositories/index.ts:144-157`) and `findByWarehouse`
(`repositories/index.ts:176-181`) both filter on `warehouse_id` without `company_id`. All three
`stock_items` indexes lead with `company_id`. Every POS sale line therefore reads stock through a
collection scan, and this is the path the phase's "synchronous MongoDB index miss" note points at.
Fix: add `{warehouse_id: 1, product_id: 1, variant_id: 1}` (or put `company_id` into the query,
which would let the existing unique index serve it). The second option is cheaper on storage and
is the one the existing index was designed for. **Partially closed:** `019_stock_items_warehouse_index.ts`
adds the index; changing the queries to include `company_id` is still open and would let the
existing unique index do the work instead.

**F2 — the reorder index the phase asks for would not be used, because the predicate is evaluated in Node.**
`findBelowReorderPoint` (`repositories/index.ts:222-250`) loads every `stock_items` row for the
company and then filters with `StockItem.isBelowReorderPoint()` in memory. The comparison is
`quantity_on_hand <= reorder_point`, a per-document comparison between two fields, which a plain
compound index cannot serve (it would need `$expr` in the query, or a stored `is_below_reorder`
flag). Adding `(company_id, warehouse_id, quantity_on_hand)` would add write cost for a query
that never touches it. Fix the query first, then index what the new query needs.

**F3 — the stock-movement report filters on `created_at` while the declared index is on `occurred_at`, and the schema does not allow `occurred_at` at all.**
`MongoReportStockMovementRepository.findByCompanyWarehouseDateRange` filters
`{company_id, warehouse_id, created_at}`; the index at `005_inventory_schema.ts:91` is
`{company_id, warehouse_id, occurred_at}`. Worse, `occurred_at` is in the collection's `required`
list but absent from its `properties` map, with `additionalProperties: false`
(`005_inventory_schema.ts:65-92`), while `MongoStockMovementEventRepository.append` writes
`created_at` and never writes `occurred_at` (`repositories/index.ts:11-30`). Read statically that
validator cannot accept the documents the repository produces. **This needs a live check before
anyone acts on it** — it is the one finding here that a single insert against a real database
would settle in seconds. **Partially closed:** `020_stock_movement_created_at_index.ts` adds the
`created_at` index the report queries; the schema inconsistency itself is untouched.

**F4 — the sync backlog read has no usable index, and the `sync_inbox` index references a field the collection does not have.**
`getPending()` queries `{status: 'pending'}` and sorts by `received_at`
(`infrastructure/sync/src/inbox.repository.ts:64-70`), but the index leads with `company_id`, so
the scan is unbounded. Separately, the `sync_inbox` schema stores the origin device as
`source_device_id` (`012_sync_schema.ts:62`) while the index is declared on `device_id`
(`012_sync_schema.ts:133`) — a field `additionalProperties: false` forbids. The `device_id`
component of that index can never match a document. The outbox schema does use `device_id`
(`012_sync_schema.ts:35`), so only the inbox side is affected. This matters directly for the
phase's "4-week sync backlog" item: paginating the backlog does not help if reading the first page
is a collection scan. **Partially closed:** `021_sync_inbox_backlog_index.ts` adds
`{status, received_at}` and `{company_id, source_device_id, status, received_at}`; the dead
`device_id` index is left in place until a profiler check justifies dropping it.

**F5 — one legacy index is dead weight.** `stock_movement_events {warehouse_id, product_variant_id, sequence_no}` (`001_initial_schema.ts:348`) is built on two fields the 005 schema no longer
populates (`product_variant_id`; the current field is `variant_id`). It still serves a
`warehouse_id` prefix, which is the only reason it is not pure overhead — and F3's replacement
index would cover that better.

---

## 7. What could not be verified here

These are the phase's own checklist items, and each needs something this environment does not
have. They stay open; nothing in this document should be read as closing them.

| Item | Why it is blocked |
| --- | --- |
| `COLLSCAN` confirmed eliminated on every report query | Needs a running MongoDB with `explain("executionStats")` per query; no MongoDB server is available in this environment. |
| Unused indexes dropped (any index not referenced in 30+ days) | Needs 30 days of `$indexStats`/profiler data from a real deployment. No profiler history exists. |
| `EXPLAIN` against the 12-month sample dataset | Needs the sample dataset (does not exist in this repo) and a database to load it into. |
| `db.collection.getIndexes()` cross-check of this table | Needs a migrated database. The table is source-derived, so it lists what the migrations *declare*, which is what a fresh install would create. |

---

## 8. Keeping this current

The inventory is a snapshot of the migrations at this commit. When an index is added or removed,
update §4 and the affected row of §5 in the same change; a stale index inventory is worse than
none, because it makes a collection scan look covered.
