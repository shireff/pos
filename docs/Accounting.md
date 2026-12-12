# Accounting: the books behind the till

The till already knew what it sold. This is what the shop earned, what it spent,
and what is in the drawer. It is a double-entry ledger, not a cash log: every
pound that comes in or goes out is posted twice, once on each side, so the books
can be checked against themselves.

## 1. The rule the shop asked about

A sale of 150 where the customer hands over 200:

- The drawer gains **150**, not 200.
- The 50 is change the cashier hands back. It is not revenue, it is not an
  expense, and **it is not a ledger line at all**. There is no change account.
- The sale posts cash 150 debit / sales revenue 150 credit, plus tax and cost of
  goods where they apply.
- The printed receipt shows **paid 200, change 50**, so the cashier's count of the
  drawer agrees with the book.

This is implemented once, in `SalePosting`. A tender set that does not settle the
sale's total is refused rather than posted.

## 2. The rules that come from the business

- **Double entry always balances.** An entry that does not balance cannot be
  constructed. It is refused, never rounded into place.
- **Posting goes to leaves only.** A heading in the chart (المصروفات، الخزينة) takes
  no postings; the accounts under it do.
- **Amounts are integer piasters.** A fractional piaster is a bug, and the database
  validator refuses one too.
- **A posted entry is never edited or deleted.** A mistake is corrected by a contra
  entry that names the original, with the reason recorded.
- **A posted voucher is never edited or deleted.** It is reversed by a contra voucher
  with its own series number, which names the voucher it undoes.
- **The sale and its entry share one write path.** `LedgerPostingOrderRepository`
  posts before the order is written, so a sale without its ledger entry is
  impossible: if the books refuse it, the sale fails and the till says so.
- **Every voucher has an approver.** A voucher without a name is an anonymous
  movement of money.

## 3. The chart of accounts

Seeded per company, in Arabic with an English second name: assets (1), liabilities
(2), equity (3), revenue (4), expenses (5). Cash on hand (1111) has one leaf per
branch (1111.1, 1111.2), created when the branch is set up. Operating expenses sit
under 52: مستلزمات 521, رواتب 522, إيجار 523, كهرباء ومياه 524, صيانة 525, نقل 526,
أخرى 527.

The cash account belongs to a branch. Two tills in two shops share a chart and
never share a drawer: the sale posting asks for the branch's cash account by role,
not by code.

### Why سلف is an asset and not an expense

An advance to an employee is money the shop will get back, usually by deducting it
from a salary. Booked as an expense it would overstate spending now, and then
overstate profit again when it is recovered. So the category **سلف** posts to
`114 سلف الموظفين`, an asset, and the spending report prints advances on their own
line, never inside the expense total. The owner sees the category in the same list
as مستلزمات and رواتب; only the account behind it differs.

## 4. Vouchers (سندات قبض وصرف)

- **سند قبض** debits the drawer (or a bank or wallet account) and credits where the
  money came from: a customer settling a balance, the owner putting in capital,
  other revenue.
- **سند صرف** debits what the money was spent on and credits the drawer: supplies,
  salaries, an advance, the rent.
- Each branch keeps **its own series** per kind: `RV-000001`, `PV-000001`, allocated
  atomically and without gaps.
- The voucher records **who issued it and who approved it**, and the posting and the
  voucher are written together.
- Reversal creates the contra voucher (a receipt for a payment, a payment for a
  receipt) and marks the original reversed. The original keeps its figures.

## 5. The reports

- **دفتر الخزينة (cash book)**: every movement through one drawer in order, with the
  balance after each one.
- **ميزان المراجعة (trial balance)**: opening, movement and closing per account for a
  period, with two computed checks in the answer: period debits equal period
  credits, and closing balances sum to zero.
- **المصروفات (spending)**: by the category the owner named when paying, with
  advances kept apart from expenses.

### The shift's cash

```
expected cash = opening float
              + cash sales
              + receipt vouchers paid in cash
              - payment vouchers paid in cash
              - refunds paid out of the drawer
```

The voucher totals are their own lines, not folded into "other", so a cashier can
recognise the sixty pounds they paid a supplier. The figure is computed from the
ledger (`GetShiftCashPosition`, `GET /api/v1/accounting/reports/shift-cash`), so it
agrees with the cash book by construction rather than by a second calculation kept
in step by hand.

## 6. Storage

Migration `057_accounting_schema` creates five collections: `accounts` (unique on
company and code), `journal_entries` (append-only, unique on company, source type
and source id), `vouchers` (unique series per branch and kind),
`expense_categories`, and `accounting_counters` for entry and voucher numbers.

## 7. The API

| method | path | permission |
|---|---|---|
| GET | `/api/v1/accounting/chart` | `accounting.view` |
| POST | `/api/v1/accounting/chart` | `accounting.chart.manage` |
| POST | `/api/v1/accounting/chart/seed` | `accounting.chart.manage` |
| GET | `/api/v1/accounting/vouchers` | `accounting.view` |
| POST | `/api/v1/accounting/vouchers/receipt` | `accounting.voucher.post` |
| POST | `/api/v1/accounting/vouchers/payment` | `accounting.voucher.post` |
| POST | `/api/v1/accounting/vouchers/:id/reverse` | `accounting.voucher.reverse` |
| GET, POST | `/api/v1/accounting/expense-categories` | `accounting.view`, `accounting.chart.manage` |
| GET | `/api/v1/accounting/reports/trial-balance` | `accounting.view` |
| GET | `/api/v1/accounting/reports/cash-book` | `accounting.view` |
| GET | `/api/v1/accounting/reports/expenses` | `accounting.view` |
| GET | `/api/v1/accounting/reports/shift-cash` | `accounting.view` |

A refusal from the books answers `422` with the rule's code (`ENTRY_UNBALANCED`,
`ACCOUNT_NOT_POSTABLE`, `VOUCHER_ALREADY_REVERSED`, …) and the numbers behind it, so
the screen can say which rule stopped the posting.

## 8. The screen and the paper

One shared screen (`packages/ui-components/src/screens/accounting`), mounted by the
desktop and the Android shell: three tabs, one action each, Arabic first, the shop's
words, spending categories as named chips, thumb-sized buttons. مدين and دائن appear
once, as the trial balance's column headings, and nowhere on the voucher form.

The voucher prints from the print lane's own document model
(`buildVoucherDocument`, `packages/domain/printing/src/voucher.ts`): A4 and 80mm
thermal from one source, with the series number, the amount in Arabic words, who
issued it, who approved it, and a signature line.
