# Pharmacy: open

Driven on 2026-12-12 from a zeroed database, 26 steps, 6 failed. Not closed.

## What was driven

The same day as grocery, because a pharmacy sells over a counter like a grocery
does: owner signs in, session names the branch, chart of accounts, units, a
category, a product, a supplier, opening stock, the cashier opens a shift, sells,
takes one back, closes the shift, the accountant reads the trial balance, the
owner reads the four reports.

What passed: the trial balance balanced at 12,000 debit and 12,000 credit, and
every report answered.

## What is wrong for this trade in particular

1. **Medicine cannot be created with a batch.** POST /api/v1/products stores
   `requiresBatchTracking=false` and `productType=simple` whatever the body asks
   for, so a pharmacy cannot hold the batch and the expiry date that its trade is
   built on. The profile in
   `packages/domain/identity/src/business-type-profile.ts` says
   `tracksBatches: true` for this type, and the product API cannot deliver it.
   Owned by the units/product lane.
2. **No batch can be received, so no batch can be sold.** Blocked by 1: the
   opening stock and the sale both run without a batch, which for this trade means
   the run above proves the till works but not that the pharmacy does.

## Defects shared with grocery, with the steps

- A unit cannot be created: POST /api/v1/units answers 500 "Document failed
  validation", so there is no unit to buy or sell by.
- A purchase order cannot name a unit: `lines.0.unitId: Invalid input`.

## Next for this type

Once batches exist: receive two batches of the same medicine with different
expiry dates, sell the earlier one first, sell past an expiry date and see what
the product does, and read the stock report to see whether it warns before a batch
expires.
