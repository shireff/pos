# The chart against the kinds of shop we sell to

This is an audit, not a change: what the account list and the posting map cover
today, and what is missing for each kind of shop the owner named. Nothing here has
been added to the chart yet.

## 1. First finding: the product has no service, wholesale or fuel type

`BusinessType` in `packages/domain/identity` is twelve retail kinds: grocery,
pharmacy, mobile, electronics, clothing, cosmetics, gifts, stationery, hardware,
bakery, bookstore, other. There is no `service`, no `wholesale`, no `fuel_station`
and no `restaurant`. A shop that sells services cannot even record what it is, so
nothing downstream (the chart, the reports, the defaults) can vary by type. That
is the first thing to fix, and it is a one-line union plus the places that switch
on it.

## 2. What every type gets right today

- A sale posts cash, card, wallet, credit or store credit to the right account and
  the revenue to 41.
- Cost of goods posts only when the lines carry a cost snapshot, so a service sale
  is two lines and touches no stock. Proven in `accounting.cycle.test.ts`.
- Returns post to 43 مردودات المبيعات, give the output tax back, and return the
  goods and the cost.
- Vouchers, customer advances, supplier payments, opening balances and the year-end
  closing all post and balance.

## 3. What is missing, by kind of shop

### Service (صيانة، استشارات، تدريب)

| missing | why it matters |
|---|---|
| an account for service revenue, separate from 41 | today a service sale and a goods sale land in the same line, so the owner cannot read how much of the month was labour |
| ضريبة خصم وإضافة (withholding) | an Egyptian company invoicing another company withholds 1% or 3%; without an account the invoice does not tie to the tax return |
| مصروفات مدفوعة مقدماً (prepaid) | rent, insurance and licences are paid in advance; today a prepayment has nowhere to sit but an expense account |

The posting side of a service sale is already correct: two lines, no stock, no cost.

### Wholesale (جملة)

| missing | why it matters |
|---|---|
| مردودات المشتريات (purchase returns) | a wholesaler returns goods to its supplier; today there is no account and no posting for it |
| خصم مسموح به and خصم مكتسب | settlement discounts after the invoice are not the same as a discount at the till, and netting them into revenue would misstate both sides |
| an ageing check against 112 | the receivable account and the customer credit ledger are two records of the same debt; nothing today proves they agree |

The receivable itself exists and a credit sale posts to it correctly.

### Pharmacy (صيدلية)

| missing | why it matters |
|---|---|
| هالك وتلف (expiry and damage write-off) | `EXPIRY_WRITE_OFF` and `DAMAGE_WRITE_OFF` already exist as stock events and post **nothing** to the books: stock disappears and the ledger never notices |
| فروق جرد (stock count variance) | `ADJUSTMENT` and `CORRECTION` are the same gap: a stock count today moves stock without a cost |
| مردودات المشتريات | near-expiry stock goes back to the distributor, which is the same missing account as wholesale |

### Fuel station (محطة بنزين)

| missing | why it matters |
|---|---|
| فروق عدادات (meter variance) | the owner is right that meters are not stock: a pump reading and the tank dip disagree by design, and the difference is a cost or a gain that has no account today |
| عمولات الدفع الإلكتروني | a station takes most of its money through cards and wallets, and the fee is a real cost; today the bank line equals the sale, so the fee has nowhere to go and the bank never reconciles |
| أمانات وتأمينات | deposits held for a fuel card or a corporate account are a liability with no account |

### Every kind of shop

| missing | why it matters |
|---|---|
| عمولات الدفع (card and wallet fees) | the settlement is less than the sale; without an account the bank line is overstated by the fee on every card sale |
| مصروفات مستحقة | 214 covers salaries only; rent, electricity and phone bills arrive after the month they belong to |

## 4. Postings that exist as events and post nothing

These are the sharpest gaps, because the system already knows the event happened:

| event the system already records | posts today | should post |
|---|---|---|
| `EXPIRY_WRITE_OFF` | nothing | Dr هالك وتلف / Cr 113 المخزون |
| `DAMAGE_WRITE_OFF` | nothing | Dr هالك وتلف / Cr 113 المخزون |
| `ADJUSTMENT`, `CORRECTION` | nothing | Dr/Cr فروق جرد / 113 المخزون |
| a purchase return | nothing | Dr 211 الموردون / Cr 113 المخزون, Cr 115 ض.ق.م مشتريات |
| the card fee on a settlement | nothing | Dr عمولات الدفع / Cr 1112 البنك |

## 5. What I would add, if you agree

Seven accounts, each because an event above needs one, and nothing else:

- 44 إيرادات الخدمات (revenue, credit)
- 45 مردودات المشتريات (contra, debit)
- 53 هالك وتلف المخزون (expense, debit)
- 54 فروق الجرد (expense, debit)
- 55 عمولات الدفع الإلكتروني (expense, debit)
- 56 خصم مسموح به (expense, debit) and 46 خصم مكتسب (contra revenue, debit)
- 116 مصروفات مدفوعة مقدماً (asset, debit), 216 ضريبة خصم وإضافة (liability, credit), 117 أمانات مدفوعة (asset, debit), 217 أمانات محتجزة (liability, credit)

Plus the three business types (`service`, `wholesale`, `fuel_station`) and the five
postings in section 4.

I have not added any of them: the owner's gate is a chart with nothing in it a shop
would never post to, and each of these should be added only with the posting that
uses it, in the same commit.
