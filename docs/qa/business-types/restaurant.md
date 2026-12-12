# Restaurant: open

Driven on 2026-12-12 from a zeroed database at tip `5fafb5b` plus this patch, with
the harness in `scripts/qa/`. 32 steps, 0 failed. Not closed — what is still
missing is listed at the end, and one of them is the reason this is not a closed
type yet.

## What was driven

`node scripts/qa/drive-restaurant.mjs` after the loop's own bootstrap and
provisioning, over the product's HTTP API only: the owner sets up three tables
(٧, ٩, الكابينة); reads the floor; adds the unit a dish is sold in and three
dishes to the menu; the host seats three guests at table ٧ and opens a bill; a
second bill on the same table is refused; the waiter rings كفتة 120.00, أرز 30.00
and 2 × شاي 15.00; takes the كفتة back with a reason; marks one dish ready for the
table; the cashier opens a shift; the table pays 60.00 in cash; the accountant
reads the trial balance; the floor is read again.

Then `scripts/qa/restaurant-receipt.test.ts` reads the sale back out of the
database and builds the guest's receipt with the printing domain.

## The numbers

| Step | Before | After |
| --- | --- | --- |
| bill total | 180.00 after three dishes | 60.00 after the كفتة was voided |
| live lines on the bill | 3 | 2 (أرز, شاي) |
| ledger, debit | 0.00 while the bill was open | 50,000 -> 56,000 across the close (the shift's float, then the 6,000 bill) |
| ledger, credit | 0.00 while the bill was open | 56,000 piasters, balanced |
| orders in the database | 0 | 1 |
| invoice number | none while open | `INV-000001`, taken at the close |

What passed, and is worth naming:

- **An open bill is not a sale.** The trial balance did not move while three
  dishes were rung and one was voided: debit 0, credit 0. No invoice number was
  taken until the close, so an abandoned table cannot leave a gap in a series the
  tax authority reads.
- **One table, one bill.** A second ticket on table ٧ answered 409 "Table ٧
  already has an open ticket (…); add to it or close it". Under a race the
  refusal comes from a partial unique index on the open ticket of a table, not
  from the read that preceded it.
- **A void leaves no money anywhere.** The bill fell 180.00 → 60.00, the voided
  line is reported at 0, the sale carries two lines (أرز, شاي), the ledger posts
  60.00 and the receipt does not name the كفتة. The line stays on the bill with
  its reason and who gave it, because a bill that silently loses a line is the
  owner's first question. A void with no reason is refused (422).
- **One close, one sale.** The table's bill became exactly one order, named the
  table on it (`table ٧`), took its invoice number at that moment, and freed the
  table. Closing it a second time answers 422 "This ticket is already closed".
- **No stock is forced on it.** The dishes carry no cost, the sale's lines move no
  stock, and the shop sold from a warehouse that holds nothing. A restaurant does
  not have to pretend every dish sits on a shelf.

## Defects found by driving, fixed in the same patch

1. **A restaurant's bill could not be saved at all.** The close answered 500
   "Document failed validation": the orders validator refuses any property it
   does not name, and it did not name `table_id` / `table_name`. Fixed by
   migration `067_order_table_on_the_bill`, which declares both as nullable.
   Found only by driving a table to its close — reading the schema would not have
   shown it.
2. **The ledger was written before the order was.** On that failed close the
   trial balance had already moved to 6,000 debit while no order existed: the
   ledger posting happens before the order save (`LedgerPostingOrderRepository`),
   so a refused write left a posting with nothing behind it. Not mine to fix — it
   is the accounting lane's decorator and the till's path shares it — and it is
   fixed there now (`96b890d`, a refused write takes its posting back with it). It
   is still the reason every run here starts from a zeroed database.
3. **Two tablets could open two bills for one table.** The use case's check is a
   read followed by a write, which holds nothing under a race. Fixed by migration
   `068_one_open_ticket_per_table`, a partial unique index on `(company_id,
   table_id)` where `status: 'open'`, with the duplicate-key refusal coming back
   as the same 409 the screen already understands.

## What is not built yet, and is not pretended otherwise

- **The kitchen has no printer and no screen.** `new` and `ready` are two states
  a waiter marks by hand on the floor screen, and the screen says so. A kitchen
  display that reads the same tickets is the next piece of work, not something
  this patch claims.
- **A dish has no cost, so a table's bill posts no cost of goods.** Revenue posts
  and the books balance, but until a dish can name its ingredients and portions
  there is no cost of sales for a restaurant, and the P&L will read better than
  the shop is doing. That is a recipe model (dish → ingredients → portion), not a
  chart change.
- **No table transfer, no merging two bills, no splitting one.** A party that
  moves tables is a void-and-re-ring today.
- **A void needs `sales.create` and nothing more.** The reason and the person are
  recorded, so the owner can see who took a line back, but there is no separate
  permission for a void and no approval threshold.

## Running the loop

```
node scripts/qa/loop.mjs restaurant        # zero, migrate, seed, provision, drive
node scripts/qa/drive-restaurant.mjs       # the trade's own steps, on a running API
npx vitest run --config vitest.qa.config.ts scripts/qa/restaurant-receipt.test.ts
```
