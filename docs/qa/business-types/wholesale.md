# Wholesale: open

Built on 2026-12-12 from `5129abf`. The wholesaler's credit is in: terms on the
customer, a due date on every charge, an ageing report that reconciles to the
receivable account, and a statement a customer can check. The delivery note is built end to end through the API; the purchase return is not
a second document here, and the reason is below.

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

### 2. A delivery note: built

`DeliveryNote` (packages/domain/sales) is the paper for goods that leave before
the invoice: the shop's own note number, lines with quantity and the agreed
price, and a status that only moves forward. The rules a wholesaler would state
without thinking about software are held by 6 tests: no lines or a non-positive
quantity refused at creation; issued once, the second issue naming the date of
the first; no invoice before the goods leave; the invoice taken once and naming
the sale that billed it; only goods that never left can be cancelled, and after
the customer signed the answer is to reverse the sale.

The wiring, proven by 6 more tests in packages/application/sales: issuing posts
the cost through `DeliveryNotePosting.lines` (debit 118 بضاعة مسلمة ولم تُفوتر,
credit 113, and nothing else - no revenue, no tax, no receivable) and writes the
stock movement, the entry and the note through one commit; the invoice clears 118
through `DeliveredGoodsInvoicePosting.lines` (debit 112 the gross, credit 41 and
212, debit 51 the cost, credit 118) using the note's own recorded cost, so the
account empties exactly as far as the delivery filled it. Numbers from the tests:
24 units at 900 plus 6 at 2,500 post 36,600 out of stock; the invoice for 48,000
net and 6,720 tax posts 54,720 to the receivable and clears the same 36,600 from
118. Routes: POST /api/v1/delivery-notes, .../[id]/issue, .../[id]/invoice.

The journal gained `delivery_note` and `delivered_goods_invoice` source types, and
migration 064 widens the entries validator, which knew five source types while the
code posted sixteen - a shift float, a purchase or a return would have been refused
by the database.

Two gaps, stated rather than hidden:

- **The cost comes from the request.** Issuing takes `costByVariant` in the body
  because a stock item carries a quantity, not a cost. That is a number a client
  supplies, and it must become the stock's own valuation before a wholesaler can
  rely on it. The note keeps what it posted, so the invoice cannot disagree with
  the delivery.
- **The three writes are ordered, not atomic.** A standalone mongod cannot run a
  multi-document transaction, so the commit writes the entry, then the movement,
  then the note. If the stock write fails, the books show goods delivered that the
  shelf still holds - which 118 explains and a count finds. The reverse order would
  leave stock short with nothing in the books to say where it went. A replica set
  turns this into one transaction, and that is the fix.

### 4. A purchase return

Not a second document. The supplier credit note route now posts a purchase return
properly (payable relieved of the gross, contra inventory, input tax back off, the
note carrying its branch), so the wholesaler's return is built on that path when it
needs its own shape - a return against a delivery note rather than against an
invoice. What must not happen is a parallel return that posts differently.

## Still to drive for this type

The whole stack, once the delivery note's account exists: a customer created
with 30-day terms, a credit sale at the limit refused and one under it accepted,
the ageing read against the trial balance, a statement printed in Arabic and
English, a delivery note moving stock with no invoice, and a purchase return
posting.
