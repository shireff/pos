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

## Defects open, found on the second half of the day

1. **A discount the shop sets up never reaches the sale.** POST /api/v1/discount-rules
   now stores the rule (it used to answer 500 "Document failed validation" because
   it wrote null into `valid_from`, which the validator requires), but a sale that
   passes `discountRuleIds` comes back with `discountTotalPiasters: 0`,
   `subtotalPiasters: 3500` and full price charged. The order the API returns does
   not even carry the rule ids, so nothing on the sale says a discount was meant to
   apply. Repro: create a cart rule, 10% with a 1,000 minimum, then sell one unit at
   3,500 naming that rule; the total stays 3,500.
   Cause, located: `CreateSaleCommand` calls
   `DiscountEngine.evaluateLineItemDiscounts` only
   (packages/application/sales/src/use-cases/index.ts:363-385), so a rule of type
   `cart` — which is what a shop's "10% off the bill" is — is filtered in and then
   never evaluated. `DiscountEngine.evaluateCartDiscounts` exists
   (packages/domain/promotions/src/domain-services/index.ts:143) and nothing calls
   it on the sale path. The fix is to evaluate cart rules against the subtotal
   after line discounts and add the result to the order's discount total, with a
   test that a 10% cart rule on a 3,500 sale charges 3,150 and that the ledger
   posts the discount, not only the sale.
2. **A voided sale is not reflected in what the till shows** until the shift is
   read: the void is accepted and the order is marked voided, but the shift's cash
   report and the ledger are the next thing to check. Not yet driven to the end.

## Still to drive for this type

Discounts and coupons, a voided sale, a sale on credit, a weighed line, the shift
cash report read against the ledger, a receipt printed in both languages, and a
settings change made by the owner and seen at the till. Until those pass, this
file stays open.
