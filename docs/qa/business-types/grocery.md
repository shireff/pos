# Grocery: open

Driven on 2026-12-12 from a zeroed database at tip `65dfc48`, with the harness in
`scripts/qa/`. 26 steps, 6 failed. Not closed.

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

## Defects open, with the steps

1. **A unit cannot be created.** POST /api/v1/units answers 500 "Document failed
   validation". The route and its repository write a whole-number conversion factor
   as an int, while the units validator types it `double`, and the shop's own name
   for the unit is stored as its abbreviation. Without a unit there is no purchase
   order, so this blocks buying for every type. Owned by the units/product lane.
2. **A product cannot be created as batch-tracked or serialized.**
   POST /api/v1/products answers 201 but stores `productType=simple`,
   `isSerialized=false`, `requiresBatchTracking=false` whatever the body says, and
   drops `baseUnitId`. Owned by the units/product lane.
3. **A purchase order cannot name a unit.** Downstream of 1: the body has no unit
   to name, and the API answers `lines.0.unitId: Invalid input`.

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

Discounts, a voided sale, a sale on credit, the shift cash report against the
ledger, a receipt printed in both languages, and a settings change from the owner.
