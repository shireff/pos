# The chart of accounts and the posting map

Every account a shop needs, and every event the product can produce with the exact
lines it posts. This file describes `packages/domain/accounting/src/domain-services/`
and nothing else: if an event is not in this table, the system does not post it.

## 1. The accounts

Class is the accounting class; side is the side a balance normally sits on.

| code | account | class | side | posts to it |
|---|---|---|---|---|
| 1111.x | خزينة الفرع (one per branch) | asset | debit | cash sales, cash refunds, cash vouchers, float in and out |
| 1112 | البنك | asset | debit | card and bank-transfer sales, bank refunds |
| 1113 | المحافظ الإلكترونية | asset | debit | wallet sales (فودافون كاش، إنستاباي، …) |
| 1114 | الخزنة الرئيسية | asset | debit | the safe the shift float comes from |
| 112 | العملاء (مدينون) | asset | debit | credit sales, customer payments |
| 113 | المخزون | asset | debit | purchases, returned goods, cost of goods sold |
| 114 | سلف الموظفين | asset | debit | advances to staff |
| 115 | ضريبة القيمة المضافة على المشتريات | asset | debit | input tax on purchases |
| 121 | أصول ثابتة | asset | debit | equipment, fit-out |
| 211 | الموردون (دائنون) | liability | credit | credit purchases, payments to suppliers |
| 212 | ضريبة القيمة المضافة المستحقة | liability | credit | output tax on sales, reversed on returns |
| 213 | أرصدة عملاء دائنة (رصيد المتجر) | liability | credit | store credit issued and spent |
| 214 | رواتب مستحقة | liability | credit | salaries earned, not yet paid |
| 215 | دفعات مقدمة من العملاء | liability | credit | money taken before the sale happens |
| 31 | رأس المال | equity | credit | opening balances, capital paid in |
| 32 | الأرباح المحتجزة | equity | credit | the year-end closing entry |
| 33 | مسحوبات المالك | equity | debit | money the owner takes out |
| 41 | إيرادات المبيعات | revenue | credit | every sale |
| 42 | إيرادات أخرى | revenue | credit | income that is not a sale |
| 43 | مردودات المبيعات | revenue (contra) | debit | every return, so the month reads "sold this much, of which this came back" |
| 51 | تكلفة البضاعة المباعة | expense | debit | the cost of what was sold (stock shops only) |
| 521 | مستلزمات | expense | debit | supplies |
| 522 | رواتب وأجور | expense | debit | salaries |
| 523 | إيجار | expense | debit | rent |
| 524 | كهرباء ومياه | expense | debit | utilities |
| 525 | صيانة | expense | debit | maintenance |
| 526 | نقل ومواصلات | expense | debit | transport |
| 527 | مصروفات أخرى | expense | debit | anything else the owner names |

Nothing in this list is invented for its own sake: each one is the account an event
in section 2 posts to. A service shop never touches 113, 115 or 51.

## 2. The posting map

Every line below is one journal line. An entry is refused unless its debits equal
its credits, so each block balances by itself.

### A cash sale of 150, paid with 200 (change 50), goods costing 90

| line | account | debit | credit |
|---|---|---|---|
| 1 | 1111.x خزينة الفرع | 15000 | |
| 2 | 41 إيرادات المبيعات | | 15000 |
| 3 | 51 تكلفة البضاعة المباعة | 9000 | |
| 4 | 113 المخزون | | 9000 |

The 200 and the 50 are nowhere in the ledger. They are on the receipt, which prints
paid 200 and change 50 so the cashier's count agrees with line 1.

### A card sale of 100, goods costing 60

| line | account | debit | credit |
|---|---|---|---|
| 1 | 1112 البنك | 10000 | |
| 2 | 41 إيرادات المبيعات | | 10000 |
| 3 | 51 تكلفة البضاعة المباعة | 6000 | |
| 4 | 113 المخزون | | 6000 |

### A sale on account of 80, goods costing 48

| line | account | debit | credit |
|---|---|---|---|
| 1 | 112 العملاء (مدينون) | 8000 | |
| 2 | 41 إيرادات المبيعات | | 8000 |
| 3 | 51 تكلفة البضاعة المباعة | 4800 | |
| 4 | 113 المخزون | | 4800 |

A split tender posts one line per account it lands in: cash to the drawer, card to
the bank, a wallet to 1113, credit to 112, store credit to 213.

### A taxed sale

Output tax is its own credit line, 212, and the revenue line carries the net:
subtotal less discount. A discount is netted into revenue rather than posted to a
separate account, so the revenue line is what the shop actually charged.

### A return of the cash sale above, in full, refunded in cash

| line | account | debit | credit |
|---|---|---|---|
| 1 | 43 مردودات المبيعات | 15000 | |
| 2 | 212 ضريبة القيمة المضافة المستحقة | (the tax) | |
| 3 | 1111.x خزينة الفرع | | 15000 + tax |
| 4 | 113 المخزون | 9000 | |
| 5 | 51 تكلفة البضاعة المباعة | | 9000 |

A refund through store credit credits 213 instead of the drawer; a card refund
credits 1112. The original sale is never edited.

### A purchase on credit: 100 net, 14 tax, nothing paid

| line | account | debit | credit |
|---|---|---|---|
| 1 | 113 المخزون | 10000 | |
| 2 | 115 ضريبة القيمة المضافة على المشتريات | 1400 | |
| 3 | 211 الموردون (دائنون) | | 11400 |

Paid at the counter, the credit goes to 1111.x for the paid part instead.

### A payment to a supplier of 50

| line | account | debit | credit |
|---|---|---|---|
| 1 | 211 الموردون (دائنون) | 5000 | |
| 2 | 1111.x خزينة الفرع | | 5000 |

### A customer paying 20 off their account (سند قبض)

| line | account | debit | credit |
|---|---|---|---|
| 1 | 1111.x خزينة الفرع | 2000 | |
| 2 | 112 العملاء (مدينون) | | 2000 |

### A customer paying 30 in advance, before any invoice

| line | account | debit | credit |
|---|---|---|---|
| 1 | 1111.x خزينة الفرع | 3000 | |
| 2 | 215 دفعات مقدمة من العملاء | | 3000 |

It becomes revenue when the sale happens, not when the money arrives.

### A payment voucher for supplies of 6

| line | account | debit | credit |
|---|---|---|---|
| 1 | 521 مستلزمات | 600 | |
| 2 | 1111.x خزينة الفرع | | 600 |

An advance on salary is the same shape with 114 سلف الموظفين as the debit: it is
money the shop will get back, not a cost.

### A shift opening with a float of 20, and closing with the counted cash

| event | account | debit | credit |
|---|---|---|---|
| open | 1111.x خزينة الفرع | 2000 | |
| open | 1114 الخزنة الرئيسية | | 2000 |
| close | 1114 الخزنة الرئيسية | (counted) | |
| close | 1111.x خزينة الفرع | | (counted) |

Neither is revenue and neither is a cost: the money was already the shop's. A shop
that keeps its float in the drawer never posts these.

### Opening balances

Each account the shop already holds is entered on its own side, and the difference
goes to 31 رأس المال, so the books open balanced.

### The year-end closing entry

Every revenue and expense account is emptied by its own balance: a credit balance
is debited, a debit balance is credited, and the difference goes to 32 الأرباح
المحتجزة. A profit is a credit there; a loss is a debit.

## 3. What the driven test proves

`packages/domain/accounting/src/accounting.cycle.test.ts` posts all of the above,
one after another, and reads the trial balance back. It asserts that every entry
balances, that the trial balance balances, and that each account closes at the
figure its postings produce. The figures from the last run:

```
1111.1 خزينة الفرع          0      (float in, everything banked to the safe)
1112   البنك             10000
1114   الخزنة الرئيسية    9400
112    العملاء            6000
113    المخزون           19200
115    ض.ق.م مشتريات      1400
211    الموردون          -6400
215    دفعات مقدمة       -3000
31     رأس المال        -30000
41     إيرادات المبيعات  -33000
43     مردودات المبيعات  15000
51     تكلفة البضاعة     10800
521    مستلزمات            600
```

A second test closes the year and asserts that no revenue or expense account keeps
a balance and that the year's profit (5400) lands in 32. A third posts a service
sale and asserts the entry is two lines, drawer and revenue, with nothing in stock.

## 4. The accounts the business types added

Each of these exists because a stock event or a settlement had no account, and each
landed with the posting that uses it:

| code | account | class | side | posted by |
|---|---|---|---|---|
| 44 | إيرادات الخدمات | revenue | credit | a service sale, when the line is labour |
| 45 | مردودات المشتريات | asset (contra inventory) | credit | a purchase return |
| 46 | خصم مكتسب | expense (contra) | credit | a supplier settlement discount |
| 531 | هالك صلاحية | expense | debit | an expiry write-off |
| 532 | تلف | expense | debit | a damage write-off |
| 54 | فروق الجرد | expense | debit | a count difference, either way |
| 55 | عمولات الدفع الإلكتروني | expense | debit | the fee a settlement says it kept |
| 56 | خصم مسموح به | expense | debit | a customer settlement discount |
| 116 | مصروفات مدفوعة مقدماً | asset | debit | a payment voucher for rent paid ahead |
| 117 | أمانات مدفوعة | asset | debit | a payment voucher for a deposit paid |
| 216 | ضريبة خصم وإضافة | liability | credit | paying a supplier with tax withheld |
| 217 | أمانات محتجزة | liability | credit | a receipt voucher for a deposit held |
| 118 | بضاعة مسلمة ولم تُفوتر | asset | debit | a delivery note, until its invoice follows |

### The postings

| event | debit | credit |
|---|---|---|
| expiry write-off, cost 12 | 531 12 | 113 12 |
| damage write-off, cost 8 | 532 8 | 113 8 |
| count shortage 3 | 54 3 | 113 3 |
| count surplus 2 | 113 2 | 54 2 |
| purchase return, 50 net and 7 tax | 211 57 | 45 50, 115 7 |
| settlement fee 2.50 | 55 2.50 | 1112 2.50 |
| discount allowed 2 | 56 2 | 112 2 |
| discount received 1.50 | 211 1.50 | 46 1.50 |
| supplier payment, 100 invoice, 97 paid, 2 withheld, 1 discount | 211 100 | 1111 97, 216 2, 46 1 |

Three rules hold across all of them: a fee is what the settlement says and never a
rate we compute; a write-off names its reason and its document, and the reason picks
the account; and withholding tax and settlement discounts keep their own accounts,
never netted into revenue, so both sides of an invoice read at their own amount.

`accounting.cycle.test.ts` posts each of these and asserts the ledger line by line.

### Where these are called from

A posting that no route calls is documentation, so each one is wired into the write
path that owns it, and the wiring is what the tests drive:

| posting | call site | what it means |
|---|---|---|
| a sale | `LedgerPostingOrderRepository.save` | an order that exists has its entry |
| a purchase | `LedgerPostingSupplierInvoiceRepository.save`, behind `POST /api/v1/purchase-orders/:id/invoice` | an invoice that exists has its entry |
| a purchase return | `LedgerPostingSupplierLedgerRepository.append`, behind `POST /api/v1/suppliers/:id/credit-notes` | a credit note and the books move together |
| a shift float | the shift open and close routes | the drawer, not revenue |

The decorators post before the document is written, so a document in the database
always has its ledger line, and each posting is idempotent on the document's own id:
a retried request posts nothing new. The credit note takes its tax from the note
itself; a note that states none is read as a net return.

| a supplier payment | `LedgerPostingSupplierLedgerRepository.append`, behind `POST /api/v1/suppliers/:id/payments` | the gross settles 211, and the withheld tax and the discount stay on 216 and 46 |
| a delivery note | the wholesale document's write path | the cost leaves stock into 118, and nothing else moves |
| the invoice for a delivery | the same write path, when the invoice follows | the sale posts in full and 118 empties into cost of sales |

### Goods delivered before the invoice

A wholesale counter hands over the goods and invoices days later. Until the invoice
exists there is no revenue, no tax and no receivable, but the stock has gone, so the
cost sits in 118 بضاعة مسلمة ولم تُفوتر:

| event | debit | credit |
|---|---|---|
| delivery note, cost 4000 | 118 4000 | 113 4000 |
| invoice follows: 6000 net, 840 tax, cost 4000 | 112 6840, 51 4000 | 41 6000, 212 840, 118 4000 |

After both, 118 reads zero. A delivery that is never invoiced leaves its cost in 118,
which is the number somebody has to chase, and that is the point of the account.
`goods-delivered.test.ts` asserts both postings and the zero.
