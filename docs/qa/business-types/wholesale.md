# Wholesale: open

Built on 2026-12-12 from `5129abf`. The wholesaler's credit is in: terms on the
customer, a due date on every charge, an ageing report that reconciles to the
receivable account, and a statement a customer can check. The delivery note and
the purchase return are not built, and the reason for each is below.

**Proof level, stated plainly.** What follows is proven by tests against the
domain services, the report and the API wiring, not by a driven run of the whole
stack. No harness run of `scripts/qa/loop.mjs wholesale` has been done, so this
type is not closed and no number here comes from a live tenant.

## What is built

- **Terms on the customer.** `customers.credit_terms_days` (migration 059,
  optional, existing customers read as zero = cash terms), carried on the
  aggregate, the create and update commands, the API schemas and the customer
  route. A negative term is refused by the aggregate.
- **A due date on every charge.** `MongoCustomerCreditPort.chargeForSale` used to
  write `due_date: null` unless the caller passed one, so nothing in the system
  could say when a debt was late and an ageing report had nothing to age. The
  charge now takes its due date from the customer's terms, and the charge's own
  `occurred_at` from the moment it was made, so the two agree.
- **Ageing.** `CreditAgeingService` (`packages/domain/crm`) settles each payment
  against the oldest open charge, the way the shop's ledger book does, then
  buckets what is left: not yet due, 1-30, 31-60, 61-90, over 90 days past due.
  A customer who has paid in advance shows a credit balance rather than losing it.
- **Ageing report that reconciles.** `CustomerAgeingReport`
  (`packages/application/reports`) adds each customer's balance beside their
  limit, flags who is over it, and prints the receivable account's own balance
  next to the total. The difference between the two is a stated number, not a
  rounding note: a non-zero difference means a charge went on an account without
  reaching the books. Route: `GET /api/v1/reports/customer-ageing?asOf=`.
- **Statement over a period.** `CustomerStatementPeriodService` opens with what
  was owed before the period, carries a running balance down every line, and
  closes at the figure the ledger folds. Route:
  `GET /api/v1/customers/{id}/statement?from=&to=`, with the labels returned
  Arabic first and English second for the shop's own paper.

## What the tests show, with the numbers

`packages/domain/crm/src/credit-ageing.test.ts` (9 tests),
`packages/application/reports/src/customer-ageing.report.test.ts` (3 tests).

- A charge of 10,000 due 1 November, read on 12 December: 41 days late, and the
  whole 10,000 sits in the 31-60 bucket, not in the bucket its sale date earns.
- Two charges (10,000 due 1 October, 5,000 due 1 December) and one payment of
  8,000 on 10 November: the payment settles the October charge first, leaving
  2,000 in 61-90 and 5,000 in 1-30, balance 7,000. Summing charges and
  subtracting payments would have given the same 7,000 and the wrong ageing.
- Report totals: customers owing 6,000 and 7,000 give 13,000, which is the
  receivable account, so `differencePiasters: 0` and `reconciles: true`. With the
  books at 15,000 the report returns `differencePiasters: 2000` and
  `reconciles: false` rather than adjusting either side.
- A customer with a 5,000 limit and 6,000 owing is flagged `overLimitPiasters:
  1000`; the one with a 20,000 limit and 7,000 owing is not.
- Statement: entries of 10,000 (5 Nov), -4,000 (20 Nov) and 6,000 (3 Dec), read
  for December, open at 6,000, show one charge of 6,000 and close at 12,000,
  which is exactly `CreditStatementService.fold` of the same entries.

## Not built, and why

### 2. A delivery note that is not an invoice

The model cannot express it today: there is no delivery document anywhere in
`sales`, and the sale is the only thing that moves stock and posts revenue.

The smallest shape that can, and the decision it needs first: a `DeliveryNote`
aggregate (company, branch, warehouse, customer, lines, `issued`/`invoiced`/
`cancelled`) that issues once and invoices once, with the invoice being the
existing sale path carrying the note's id. The open question is the books, not
the document. Goods that leave before the invoice are no longer in the shop but
are still owed to it, so issuing has to move the value out of inventory (113)
into an asset account for goods delivered and not yet invoiced, and the invoice
then clears that account into the receivable. That account does not exist in the
chart, and the chart lane is the one adding accounts this hour. Moving stock
without that posting would be the same defect the chart lane just closed for
write-offs: stock leaves and the ledger does not notice. So the document waits
for the account rather than shipping a stock movement the books cannot follow.

### 4. A purchase return

Not built. `purchasing` has no return document, and the posting side is the
chart/vouchers lane's: مردودات المشتريات and the payable side of a supplier
return are on their list from the same round of instructions. Building the
document before their account lands would put two truths in the chart, which is
the thing we are trying not to do. The document is the next thing in this lane
once that account exists.

## Still to drive for this type

The whole stack, once the delivery note's account exists: a customer created
with 30-day terms, a credit sale at the limit refused and one under it accepted,
the ageing read against the trial balance, a statement printed in Arabic and
English, a delivery note moving stock with no invoice, and a purchase return
posting.
