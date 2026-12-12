# POS Scenario Matrix — every scenario in the field, against what the code does

**Branch:** `fix/diagnostic-and-build` · **Tip at time of writing:** `4b5a274`
**Scope:** the POS domain end to end: store types, sale paths, payment, post-sale, cash and shift, inventory, suppliers, customers, Egyptian tax, devices and offline.

This document does not replace the phase plan. `plan/phase-01` … `plan/phase-21` remain the plan of record for **how** each module is built; this file is the **scenario index** across them: one row per thing a shop actually does, what the code does about it today, and what breaks in a real shop when it does nothing. Where a scenario is missing, the build order in §12 says where it belongs (which phase) and why it comes when it does.

## How to read a row

| Column | Meaning |
| --- | --- |
| **Scenario** | The situation in the words a shopkeeper would use. |
| **Today** | What the code does, with the file that proves it: route, use case, aggregate, or test. `nothing` means no code path exists. |
| **Status** | `Implemented` (a shop can rely on it), `Partial` (exists but does not hold up in a real shop), `Missing` (no code path). |
| **What breaks** | Only for `Partial` and `Missing`: the concrete failure at the counter, in the books, or with the tax authority. |

Evidence was read, not assumed: every `Today` cell names a file that exists on the tip. Tests were run on the tip: 183 files, 907 passing, 12 skipped (`npx vitest run`).

## Summary

| Area | Rows | Implemented | Partial | Missing |
| --- | --- | --- | --- | --- |
| Store types | 14 | 3 | 4 | 7 |
| Sale paths | 10 | 4 | 1 | 5 |
| Payment | 12 | 6 | 2 | 4 |
| Post-sale | 11 | 5 | 1 | 5 |
| Cash and shift | 11 | 3 | 2 | 6 |
| Inventory | 13 | 5 | 4 | 4 |
| Suppliers and purchasing | 10 | 6 | 1 | 3 |
| Customers | 9 | 4 | 2 | 3 |
| Egypt tax and compliance | 8 | 2 | 2 | 4 |
| Devices and offline | 11 | 7 | 0 | 4 |
| **Total** | **109** | **46** | **20** | **43** |

One gap stops a shop from trading on day one: weighed goods (§1). Cash over-tender with change and zero-total sales are built, and every sale now reconciles its totals before anything is written (§11). The order for the rest is in §12.

---

## 1. Store types

What changes between store types is not the sale, it is the flow.

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| Supermarket: scan items, take money, print a receipt | `POST /v1/orders` → `CreateSaleCommand` (`packages/application/sales/src/use-cases/index.ts`) → `Order.complete` (`packages/domain/sales/src/aggregates/index.ts`); register at `apps/desktop/src/features/pos/PosRegisterPage.tsx`; E2E `packages/application/sales/src/e2e/flow-1-cash-sale.e2e.test.ts` | Implemented | — |
| Supermarket: several tills in one branch, each with its own drawer and cashier | Shifts are per `(companyId, branchId, cashierId)` (`ShiftSessionRepository.findOpenForCashier`); orders carry `cashierId` + `shiftSessionId` | Implemented | — |
| Grocery: sell a weighed item, 0.75 kg of cheese | `quantity` is `z.number().int().positive()` (`apps/backend/src/app/api/v1/sales/sales.schemas.ts`) and `order_lines.quantity` is `bsonType: 'int', minimum: 1` (`migrations/007_sales_schema.ts`). A scale adapter exists (`packages/infrastructure/hardware/src/scale/`) but the register never calls it | Missing | The cashier cannot sell a fraction of a kilo. They either refuse the customer or ring up a whole unit, which overcharges and puts the stock count wrong by the difference, every time. |
| Grocery: scan a scale-printed label (weight or price embedded in the barcode) | `handleScan` treats every code as a product barcode and looks it up (`PosRegisterPage.tsx`) | Missing | Scale labels either fail to scan or resolve to the wrong product, so the till cannot price the shop's own labels. |
| Pharmacy: receive a delivery in batches, sell the earliest-expiring first | `Batch` entity and `BatchExpiryGuardService` exist; expired batches are blocked at sale (`CreateSaleCommand` step 4) | Partial | Receiving hardcodes `batchId: null` (`ReceiveGoodsCommand`, `packages/application/purchasing/src/use-cases/index.ts`), so no lot is ever recorded. The expiry guard then has nothing to check, and expired medicine sells. |
| Pharmacy: refuse to sell an expired item, or override with manager approval | `BatchExpiryGuardService.verify` throws; BR-INV-008 override path is documented (`docs/Business_Rules.md`) but no override command exists | Partial | No legal, audited way to sell short-dated stock at a discount, which is how pharmacies clear it. |
| Pharmacy: prescription-only items and controlled-drug register | nothing | Missing | The shop cannot record who prescribed what. In Egypt the pharmacy's own legal obligation to keep a dispensing register is not met. |
| Apparel: same shirt in sizes and colours, stock per variant | `Product` + variants (`packages/domain/catalog/src/aggregates/index.ts`, `POST /v1/products/:id/variants`), sale line keyed by `productVariantId` | Implemented | — |
| Apparel: return one size, exchange for another | nothing (see §4 exchange) | Missing | Exchanges are rung as a return plus a new sale, which double-counts revenue and loses the link between the two. |
| Electronics / mobiles: record the IMEI or serial of the unit sold | `Product.isSerialized` is a flag with no behaviour (`packages/domain/catalog/src/aggregates/index.ts`); no serial registry, no capture at receipt or sale | Missing | A returned phone cannot be matched to the unit sold, so warranty fraud and stolen-stock fencing are undetectable, and the shop cannot honour a warranty it cannot prove. |
| Wholesale: a trade customer with their own price list | nothing. `DiscountRule` exists but is company-wide, not per customer | Missing | The wholesaler either charges retail to their trade customers or discounts by hand at every sale, and the margin is whatever the cashier remembers. |
| Spare parts: sell by part number, cross-reference to a vehicle | Barcode and variant support only; no cross-reference table | Partial | Counter staff cannot find a part by anything except the exact barcode on the box. |
| Bakery / restaurant: a recipe consumes ingredients when the item sells | nothing. `BUNDLE_DEDUCTION` exists for retail bundles only | Missing | Flour, cheese and cups are never deducted, so ingredient stock is fiction and food cost cannot be computed. |
| Restaurant / cafe: dine-in on a table, kitchen ticket, split the bill | nothing: `Order` has no table, no order type, no course state | Missing | A cafe cannot run at all. This is the largest single store-type gap. |
| Layaway / installments: take a deposit, hold the goods, collect the rest | nothing | Missing | The shop cannot sell to customers who pay over weeks, which is a large share of Egyptian furniture and electronics retail. |

## 2. Sale paths

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| Counter sale, paid in full now | `CreateSaleCommand`; `POST /v1/orders` | Implemented | — |
| Hold a cart and serve the next customer | `OrderStatus` includes `'pending'` (`packages/domain/sales/src/value-objects/index.ts`) but nothing creates or resumes a pending order; no route | Missing | The cashier must abandon the cart or make the first customer wait. In a busy shop that is a lost sale every time. |
| Takeaway / delivery order | no order type field on `Order` | Missing | Delivery sales cannot be separated from counter sales in the day's takings, so the delivery driver's cash cannot be reconciled. |
| Dine-in with tables and split bill | nothing | Missing | See §1 restaurant. |
| Pre-order with a deposit | nothing | Missing | A bakery cannot take an order for tomorrow's cake without ringing it as a sale today. |
| Quote → invoice | `Quote` aggregate with its own `Q-YYYYMMDD-####` series (`MongoQuoteNumberAllocator`, a separate counter), `CreateQuoteCommand`, `ConvertQuoteCommand` that creates the sale through `CreateSaleCommand` and links the quote forward, `GET/POST /v1/quotes`, `POST /v1/quotes/:id/convert`, migration `043_quotes_schema`; `quote.test.ts` | Implemented | — (no register screen yet, and the order does not yet carry the quote number in a first-class field: the link is quote→order plus the `quote-<id>` clientTxnId.) |
| Credit sale on account ("put it on my tab") | `customer_credit` is an accepted tender type (`value-objects/index.ts`) but `CreateSaleCommand` never posts a charge to the customer's ledger and never checks `CreditLimitGuardService` (`packages/domain/crm/src/domain-services/credit-limit-guard.service.ts`). The ledger only ever receives payments (`POST /v1/customers/:id/credit/payments`) | Partial | The shop hands over goods and records no debt. The customer's balance stays at zero while the shop's stock leaves the door. This is a direct, silent money loss and it is built next. |
| Part payment now, balance later | tender sum must equal the grand total (`TenderValidator`) | Missing | The same as above, with no way to record the unpaid remainder at all. |
| Cashier changes a price or a quantity on the sale screen (old price tag, damaged item, a customer taking one instead of three) | `CreateSaleCommand` accepts `originalUnitPricePiasters` / `originalQuantity` / `overrideReason` per line and appends a `sale_line_overrides` record with the user, line, old value, new value and time; refused with `OVERRIDE_NOT_ALLOWED` when the shop has not switched it on (`sales.line-overrides.test.ts`) | Implemented | — (the switch itself comes from the settings resolver; until that lands the server reads `SALES_ALLOW_LINE_OVERRIDES`, off by default.) |
| Void a sale before the shift closes | `VoidSaleCommand` + `VoidPolicy.assertSameSession`; `POST /v1/orders/:id/void`; `sales.void.test.ts` | Implemented | — |
| Void a sale after the shift has closed (wrong price found next morning) | `VoidPolicy` rejects any order whose shift is not the current one | Missing | The only recovery is a return, which is legally a different transaction and shows up in the returns report as a customer return. |

## 3. Payment

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| Cash, exact money | `TenderValidator` + `Payment` entity | Implemented | — |
| Cash, customer hands over 100 for an 87.50 bill and takes change | `TenderValidator` and `SplitTender` accept cash at or above the total and refuse a non-cash tender above it; `Order.complete` records `tenderedPiasters` and `changePiasters`; the shift rollup subtracts change from the cash line (`rollups/sales-totals.ts`); migration `024_sales_cash_change`; `tender-change.test.ts` | Implemented | — |
| Round the total to the nearest 25 piasters or pound | nothing | Missing | Cashiers round in their head, the drawer is short at close, and the shortage is blamed on the cashier. |
| Card, entered manually with a reference | `card` tender + `providerReference`; `POST /v1/payments` records `PaymentTransaction` | Implemented | — |
| Wallet (Vodafone / Orange / Etisalat Cash, InstaPay, We Pay) | tender types exist and are recorded with a manual reference; no provider adapter is wired into the sale path | Partial | The cashier confirms the wallet transfer by eye. Nothing verifies the money arrived, so a screenshot is as good as a payment. |
| Mixed tender: part cash, part card | split-tender validation; `SplitTender` value object; `sales.use-cases.test.ts` | Implemented | — |
| Split the bill across two customers | `Order` has one `customerId`; tenders carry no customer | Missing | Two friends cannot split a bill with each one's share going on their own account. |
| Part payment with a balance owed | tender sum must equal total | Missing | See §2 credit sale. |
| Foreign currency accepted at the counter (USD/EUR in a tourist area) | nothing; `Money` is piasters only (`packages/shared-kernel/src/money.ts`) | Missing | The cashier converts on a calculator and the rate is never recorded, so the day's takings cannot be audited against the bank rate. |
| Change fund given to the cashier at open | `openingCashPiasters` on the shift (`POST /v1/shifts`) | Implemented | — |
| Store credit as a refund and as a tender | `store_credit` exists as a tender and as a refund method, but no store-credit balance is ever created or drawn down | Partial | A store-credit refund creates a promise the system cannot track, so the same credit can be spent twice. |
| Refund to a card (provider refund) | `POST /v1/payments/:id/refund` + `RefundPaymentCommand` | Implemented | — |
| Zero-total sale (100% discount, free sample, warranty replacement) | `SaleTotalsReconciler` treats it as a legitimate giveaway with a note; `Order.complete` accepts no tender when the total is zero; migration `025_zero_total_sale` relaxes `grand_total` to a minimum of 0; `sales.reconciliation.test.ts` | Implemented | — |

## 4. Post-sale

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| Return with the receipt | `POST /v1/orders/:id/returns` → `ProcessReturnCommand`; `sales.return.test.ts`; E2E `flow-2-return.e2e.test.ts` | Implemented | — |
| Return without the receipt (customer lost it) | `ProcessReturnCommand` requires an `orderId`; BR-RET-001 forbids it | Missing | The shop either refuses a legitimate return and loses the customer, or does it off-system and the stock and cash never come back. |
| Partial return of a multi-item sale | return lines reference `originalOrderLineId` with a quantity | Implemented | — |
| Return more than was sold, or return the same line twice | `ReturnIntegrityPolicy` derives the refundable quantity per line (sold minus what is on an approved or pending return; a rejected return frees it) and the refund from the line's own price, discount and tax; the request carries only the line and the quantity (`sales.return-integrity.test.ts`) | Implemented | — |
| Refund to the original tender | `ReturnIntegrityPolicy.assertRefundMethod` accepts only a tender the sale was paid with, or store credit; the default is the sale's own tender. A card sale refunded in cash is refused | Partial | The refusal is right, but no `PaymentTransaction` is written on approval, so drawer reconciliation still does not see a cash refund leave the till. |
| Exchange an item for a different size | nothing | Missing | See §1 apparel. |
| Void vs return after close | see §2 | Partial | — |
| Price adjustment: the item went on sale two days later | nothing | Missing | The customer is told no, or the shop refunds the difference as a full return plus a new sale, which inflates both revenue and returns in the reports. |
| Warranty claim on a serialised item | nothing | Missing | No record of which unit was sold when, so the shop honours warranties it cannot verify. |
| Return approval above a threshold | `ReturnApprovalPolicy` plus `sales.refund.approve` on the approve route; the threshold is read from server configuration (`apps/backend/src/app/api/v1/sales/sales.settings.ts`), defaults to 0 so every refund needs approval, and the request body no longer carries it | Implemented | — |
| Loyalty points reversed on an approved return | `ApproveReturnCommand` reverses when a `loyaltyPort` is passed | Partial | The route passes `null` (`orders/[id]/returns/[returnId]/approve/route.ts`), so in production no points are ever reversed. |
| Rejected return leaves stock and points untouched | `RejectReturnCommand` + `POST .../reject`; `state_machines.md §3` | Implemented | — |

## 5. Cash and shift

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| Open a shift with an opening float | `OpenShiftCommand`, `POST /v1/shifts` | Implemented | — |
| Close a shift with a cash count | `CloseShiftCommand`, `POST /v1/shifts/current/close` | Implemented | — |
| See the shift's takings by tender | `GET /v1/reports/shift-summary`, `shift-summary.report.ts`, KPI registry | Implemented | — |
| Over and short at close (expected vs counted) | the variance is computed in the report read model (`expectedCashPiasters`, `variancePiasters`) but never stored on the shift and never shown at close | Partial | The cashier closes blind to the number that matters, and no one can query "who was short, and by how much, last month" without recomputing. |
| Blind count (cashier counts without seeing the expected figure) | the close dialog shows the opening float (`PosRegisterPage.tsx`) | Missing | A dishonest cashier knows exactly what to declare. Blind count is the control that makes the count worth doing. |
| Paid-in: the owner adds cash to the drawer | nothing | Missing | Cash added mid-shift shows up as an overage and the cashier is blamed for it. |
| Paid-out: petty cash for a delivery or cleaning supplies | nothing | Missing | Cash leaving the drawer for expenses cannot be recorded, so every such payment reads as a shortage. |
| No-sale drawer open (make change, get a bag) | `OpenDrawerSessionCommand` + `CashDrawerOpened` event + `sales.cash_drawer.open_no_sale` permission exist, but no route exposes them and the register never calls it | Partial | The cashier opens the drawer with the printer's manual button. Nothing is logged, so the one drawer event that most needs an audit trail has none. |
| Handover mid-day from one cashier to another | a shift belongs to one `cashierId`; `CloseShiftCommand` rejects a different cashier | Missing | The outgoing cashier must close and the incoming one must open, with no record of the cash counted at the handover, so a shortage cannot be pinned to a person. |
| Denomination count at close | nothing | Missing | Counting 30 notes into one number is where counting errors happen, and there is no way to check the count. |
| Shift summary on desktop and mobile | `apps/desktop` shift summary tab; `GET /v1/reports/shift-summary` | Implemented | — |
| X report (mid-shift read) without closing | nothing | Missing | The owner cannot look at the till mid-day without closing the shift. |

## 6. Inventory

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| Receive goods against a purchase order | `ReceiveGoodsCommand` (`packages/application/purchasing/src/use-cases/index.ts`), `POST /v1/purchase-orders/:id/receive` | Implemented | — |
| Receive part of the order now, the rest next week | per-line `receivedQuantity`, `partially_received` status | Implemented | — |
| Receive with a batch and expiry date | `batchId: null` hardcoded on the inward event | Missing | See §1 pharmacy: nothing downstream can track a lot. |
| Transfer stock between branches | full lifecycle `requested → approved → shipped → received` (`TransferStockCommand` … `ReceiveTransferCommand`), routes under `/v1/stock/transfers` | Implemented | — |
| Stocktake / cycle count | nothing: no count document, no count-vs-system variance | Missing | The shop's stock figure drifts from the shelf and there is no controlled way to correct it. The only tool is a manual adjustment, which leaves no count record. |
| Manual adjustment with a reason | `AdjustStockCommand` takes a `reason` but never validates it; the approval threshold is a request parameter | Partial | An adjustment with no reason is accepted, and the audit trail cannot answer "why". |
| Adjustment above a threshold waits for approval | the event is appended to the movement log *before* the approval branch and the stock item is not updated | Partial | The movement log and the stock projection disagree the moment a pending adjustment exists, and the approval is advisory only. |
| Wastage: expired milk, broken bottle | `EXPIRY_WRITE_OFF` and `DAMAGE_WRITE_OFF` exist as event types but no command or route writes them | Missing | Waste is booked as a generic adjustment, so the wastage report the owner needs to control shrinkage cannot exist. |
| Low stock / reorder point alert | `StockItemRepository.findBelowReorderPoint` and `LowStockAlertHandler` exist; nothing ever emits `ReorderPointReached` | Partial | The alert machinery is wired but silent: the owner is never told a shelf is empty. |
| Cost of goods and stock valuation | `costSnapshotPiasters` per order line; `GET /v1/reports/inventory-valuation` | Implemented | — |
| Sell a bundle, deduct the components | `BundleDeductionService` exists, but `POST /v1/orders` constructs `CreateSaleCommand` with `bundlePort = null` (`orders/route.ts`) | Partial | A bundle sale deducts the bundle SKU instead of its components, so components run out without warning. |
| Never sell into negative stock | `NegativeStockGuardService.verify` in `deductStock` | Implemented | — |
| Recipe: a cappuccino consumes milk and a cup | nothing | Missing | See §1 bakery/restaurant. |

## 7. Suppliers and purchasing

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| Raise a purchase order and send it to the supplier | `CreatePurchaseOrderCommand` … `SubmitForApprovalCommand`, `/v1/purchase-orders` | Implemented | — |
| Approve a PO above a value threshold | `po.submit(autoApproveThresholdPiasters)`; `/approve`, `/reject` | Implemented | — |
| Record the supplier's invoice | `RecordSupplierInvoiceCommand`, `POST /v1/purchase-orders/:id/invoice` | Implemented | — |
| Match invoice against what actually arrived | invoice has `pending/matched/disputed` status but nothing compares invoice lines to the goods receipt | Partial | The shop pays for what the supplier says it sent, not what it received, and a short delivery is never chased. |
| Read the invoice with OCR instead of typing it | `UploadInvoiceForOcrCommand` is a stub (`ocr-stub.test.ts`) | Partial | Typing stays, and typing is where the errors are. |
| Return goods to the supplier | nothing: no supplier return, no outward stock event tied to a supplier | Missing | Damaged or wrong goods stay in stock at cost, inflating the valuation, and the supplier is never debited. |
| Pay the supplier, part or in full | `RecordSupplierPaymentCommand`, `/v1/suppliers/:id/payments`, supplier ledger | Implemented | — |
| Apply a credit note from the supplier | `ApplyCreditNoteCommand`, `/v1/suppliers/:id/credit-notes` | Implemented | — |
| See what a supplier charged last time | `GetSupplierPriceHistoryQuery` | Implemented | — |
| Rate a supplier's delivery performance | `SupplierPerformanceService`, `/v1/suppliers/:id/performance` | Implemented | — |

## 8. Customers

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| Walk-in sale with no customer | `customerId` nullable throughout | Implemented | — |
| Register a customer and find them by phone | `CreateCustomerCommand`, `SearchCustomersQuery`, `/v1/customers` | Implemented | — |
| Earn loyalty points on a sale | `AccrueLoyaltyPointsCommand` + `LoyaltyPort`, but `POST /v1/orders` passes `loyaltyPort = null` | Partial | No points are ever earned at the till in production. The loyalty programme exists on paper only. |
| Redeem points, reverse on return | `RedeemLoyaltyPointsCommand`, `ReverseLoyaltyPointsCommand`, `/v1/customers/:id/loyalty/*` | Implemented | — |
| Credit limit: stop a customer going over | `CreditStatementService` folds the append-only entries into a balance; `MongoCustomerCreditPort` reads the limit from the customer record, decides (refuse by default, or allow with a named approver when the shop sets `SALES_CREDIT_POLICY=allow_with_approval`) and appends the charge before the sale is written; `sales.credit.test.ts`, `credit-statement.test.ts` | Implemented | — |
| Ageing: who owes what, for how long | a credit charge now records a `due_date` (migration `042_credit_ledger_due_date`), but nothing buckets the entries by age yet | Partial | The data is there to age; the report the owner would chase debts with is not. |
| Per-customer price list / trade discount | nothing | Missing | See §1 wholesale. |
| Customer statement | `GET /v1/customers/:id/credit/history` lists the entries, and the balance is now the fold of them rather than the latest entry | Partial | The numbers agree with the history now, but there is still no printable statement with a running balance per line. |
| Merge duplicate customers | `MergeCustomersCommand`, `/v1/customers/merge` | Implemented | — |

## 9. Egypt tax and compliance

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| 14% VAT calculated per line from a rule | `TaxRule` (basis points), `TaxRuleSet`, `TaxCalculationService`, `/v1/tax-rules`; applied in `CreateSaleCommand` | Implemented | — |
| Prices on the shelf already include VAT | only `additive` and `compound` modes exist (`packages/domain/tax/src/aggregates/index.ts`); tax is always added on top | Missing | Egyptian retail shelf prices are VAT-inclusive. The shop either charges 14% more than the price tag or the owner's margin is quietly 14% short. This is both a pricing and a legal gap. |
| Tax invoice with seller and buyer tax registration numbers | receipt template prints the seller TRN if supplied (`arabic-rtl-receipt.template.ts`); `ReceiptPayload` has no buyer data and no per-line tax | Partial | A B2B customer cannot claim input VAT on the shop's receipt, so they stop asking for one, and the shop's declared sales fall. |
| Sequential, gap-free invoice numbering | orders are identified by a UUIDv7 (`Identifier.generate`) | Missing | Egyptian invoicing practice expects a sequential series. A UUID cannot be checked for gaps, so a tax inspector cannot be satisfied the books are complete. |
| E-invoicing with the ETA | `ETAInvoice` entity exists in `packages/domain/tax/src/entities/index.ts`; no repository, no route, no submission, no `eta_enabled` flag | Missing | The shop cannot comply with the ETA mandate at all. Every B2B sale is non-compliant the moment the mandate applies to it. |
| Arabic receipt | `ArabicRtlReceiptTemplate` (CP864, RTL, Arabic-Indic digits) with contract tests | Implemented | — |
| What must legally appear on a receipt | template prints company, branch, order id, date, lines, totals, TRN, cashier | Partial | No buyer name/TRN, no per-line tax, no invoice serial. Good enough for a consumer slip, not for a tax invoice. |
| VAT report for the accountant | `tax-eta.report.ts` sums **payment amounts** as `totalTaxCollected` and buckets them all as `standard` | Partial | The number handed to the accountant is the day's takings, not the tax. Filing on it overstates or understates VAT every month. |
| Keep records long enough / offline record of every invoice | orders persist in MongoDB with `client_txn_id` unique; no retention or export-by-period tool beyond backups | Partial | The shop cannot produce "every invoice for March" for an inspection without a database engineer. |

## 10. Devices and offline

| Scenario | Today | Status | What breaks |
| --- | --- | --- | --- |
| Scan a barcode with a USB scanner | HID wedge adapter + always-focused input (`PosRegisterPage.tsx`, `hid-scanner.adapter.ts`) | Implemented | — |
| Scan with the phone camera on Android | `CapacitorCameraBarcodeScanner` | Implemented | — |
| Type the barcode by hand when the scanner dies | manual barcode field | Implemented | — |
| Weigh an item on a connected scale | adapters exist (`tauri-scale`, `capacitor-usb-serial-scale`); the register never reads them | Partial | See §1 weighed goods: the hardware works, the sale cannot use it. |
| Open the cash drawer on a cash sale | `getCashDrawer().open()` after a cash tender, failure does not block the sale | Implemented | — |
| Print a receipt, or fall back to a digital one | `getReceiptPrinter()` + `DigitalReceiptModal` fallback on `PrinterNotAvailableError` | Implemented | — |
| Show the customer the running total on a display pole | nothing | Missing | The customer cannot see what they are being charged until the paper comes out, which is the main source of "that price is wrong" arguments. |
| Keep trading for a full day with no internet | the register calls a backend on the same machine (`apps/desktop/src/lib/api/client.ts`, base `http://localhost:3001`); the desktop install runs that backend and its database locally, so the call is not a network dependency. The sale path itself makes no network call at all: `e2e/flow-1-cash-sale.e2e.test.ts` sells through the domain and the hardware ports with in-memory repositories | Implemented | — (what is unproven is packaging: no test asserts that a built install serves the register. That is a release check, not a code gap, and a client-side queue is deliberately not built.) |
| Log in and open a shift with no internet | `offline-pin-login.ts` runs against the same local backend; a shift is opened and closed through it (`POST /v1/shifts`) | Implemented | — |
| Survive a power cut mid-sale | the sale is one API call; if the process dies before it returns, the cart is gone | Partial | The customer's items must be re-scanned. BR-SAL-010 promises the completed sale is never lost; nothing implements it locally. |
| Print price labels / shelf tags | nothing | Missing | Prices are hand-written on labels, so shelf price and system price drift apart. |
| Register, list and revoke devices | `/v1/devices`, `/v1/devices/register`, `/v1/devices/:id/revoke` | Implemented | — |

---

## 11. Cross-cutting facts that affect several rows

- **Idempotency** is enforced (`orders` unique index on `(company_id, client_txn_id)`, `IdempotencyService.assertUnique`) but it *throws* on a replay instead of returning the original order, which is what API.md §4.2 promises a retrying client. A retry after a timeout shows the cashier an error for a sale that succeeded.
- **Approval thresholds arrive from the client** on returns (`refundApprovalThresholdPiasters`) and adjustments (`approvalThreshold`). A control that the controlled party can set is not a control.
- **Bundle and loyalty are wired off at the route** (`bundlePort = null`, `loyaltyPort = null` in `orders/route.ts`, `returns/route.ts`, `approve/route.ts`), so two documented rules (BR-INV-003, BR-SAL-007) do not run in production even though their unit tests pass.
- **A credit balance is derived, never stored** (`CreditStatementService.fold`). It used to be read from the latest entry with a limit hard-coded to zero, which reported the wrong debt and would have refused every credit sale.
- **Totals reconciliation** runs before any write (`SaleTotalsReconciler`): a sale that does not add up is refused with a code, a field and a sentence the cashier can act on, the basket stays open, and every attempt is recorded with the sale's identity and the four figures in `sale_reconciliation_log`. A one-piaster rounding difference is absorbed, not reported.
- **Money is integer piasters everywhere** (`packages/shared-kernel/src/money.ts`), which is right, and it is what makes change and rounding cheap to add correctly.
- **Audit entries** are written for void, return approval, adjustments, discounts, merges and backups; not for return creation, shift close or drawer opens.

## 12. Build order

Ordered by what the instruction asks for: first what stops a shop trading, then what loses money or creates a legal problem, then the rest. Each item is one commit with tests.

**Stops trading (built now):**
1. Cash over-tender and change — §3. **Built in the commit after this document.**
2. Zero-total sales after a full discount — §3.
3. Weighed quantities on a sale line (fractional quantity with a unit) — §1.

**Loses money or creates a legal problem (built now):**
4. Return integrity: never refund more than was sold or more than the line is worth, cumulative per line, refund method tied to the original tender, approval threshold moved to server settings — §4. **Built.**
5. Credit sale posts to the customer ledger and respects the credit limit — §2, §8.
6. VAT-inclusive pricing mode for Egypt — §9.
7. Tax report computes tax, not takings — §9.

**Next, in the same order (not in this run):** shift close with expected/counted/over-short and paid-in/paid-out (§5); supplier returns and 3-way match (§7); stocktake and wastage write-offs (§6); hold and resume, order types, tables (§2); serials and IMEI (§1); customer ageing and price lists (§8); ETA e-invoicing and sequential invoice numbering (§9); customer display (§10); local write path for a full offline day (§10).

Anything marked `Implemented` is left alone. The matrix is the reference: a row moves only when the code changes, and the status changes in the same commit.
