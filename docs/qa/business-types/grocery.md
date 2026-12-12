# Grocery: open

Driven on 2026-12-12 from a zeroed database at tip `5129abf`, with the harness in
`scripts/qa/`. 30 steps, 0 failed. Not closed: the steps below are the ones driven
so far, and a type closes only when the whole day passes, including the ones
listed under "still to drive".

## What was driven

Owner signs in; the session names the branch to work in; company profile; the
warehouses; the chart of accounts; the shop's units; a category; a product and its
variant; a batch-tracked product; a serialized product; a supplier; a purchase
order submitted, approved, received and invoiced; opening stock; the cashier opens
a shift, sells two units for cash, takes one back, closes the shift; the
accountant reads the trial balance; the owner reads daily sales, P&L, inventory
valuation and tax.

What passed: the trial balance came back balanced at 12,000 debit and 12,000
credit after the sale and the return, and every report answered.

## Defects fixed since the first run

1. **A unit could not be created.** POST /api/v1/units answers 500 "Document failed
   validation". The route and its repository write a whole-number conversion factor
   as an int, while the units validator types it `double`, and the shop's own name
   for the unit is stored as its abbreviation. Without a unit there is no purchase
   order, so this blocked buying for every type. Fixed by the units lane at
   5129abf; the run above creates pcs, kg and box and stores the shop's own name
   for each.
2. **A product could not be created as batch-tracked or serialized.** The route
   stored `productType=simple` and `isSerialized=false` whatever the body said.
   Fixed at 5129abf; the run above stores `requiresBatchTracking=true,
   productType=batch` and `isSerialized=true`.
3. **A purchase order could not name a unit**, downstream of 1. Fixed with it.
4. **Receiving goods and recording the supplier invoice answered 500 "Document
   failed validation"**: the goods-receipt, its lines and the invoice wrote null
   into fields their validators type as strings (`notes`, `variant_id`,
   `discrepancy_type`, `attachment_url`). Fixed here; the run above receives 24
   units and records the invoice.

## Fixed on the way, with proof

- A freshly migrated database could not be seeded at all: `npm run db:refresh`
  died at the first seed. Three seeds wrote platform-wide rows the per-company
  validators reject, and two of them (roles, permissions) are obsolete because
  provisioning creates a tenant's own. Proof: the loop's bootstrap now seeds
  subscription plans, the platform admin and the licence cleanly on an empty
  database.
- The migration chain could not load: `058_company_enabled_tender_types` had no
  `down`, and the runner refuses a migration it cannot roll back, so no install
  could migrate. Proof: the loop migrates from empty every run.
- A cashier could not open a shift: the shift repository wrote `null` into
  `closed_at` and `closing_cash_piasters`, which the validator types as a date and
  an int, so the insert was refused with "Document failed validation". Proof: the
  shift opens and closes in the run above.
- A purchase order could not be saved for the same reason (`notes`,
  `requested_by_user_id` and three more written as null into string fields). Proof:
  the purchase order is created.
- Nothing returned the caller's branch, though the shift, the sale and the purchase
  order all need one. Proof: the session now names it, and the run opens a shift.
- A refused body said "Invalid input; Invalid input" and named no field. Proof: the
  purchase order above now answers `lines.0.unitId: Invalid input`.

## Still to drive for this type

Discounts and coupons, a voided sale, a sale on credit, a weighed line, the shift
cash report read against the ledger, a receipt printed in both languages, and a
settings change made by the owner and seen at the till. Until those pass, this
file stays open.
