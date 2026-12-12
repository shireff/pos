import {
  Order,
  Return,
  ReturnLine,
  ReturnRequested,
  ShiftSession,
  OrderCompleted,
  CashDrawerOpened,
  TenderType,
  RefundMethod,
} from '@packages/domain-sales';
import {
  TenderValidator,
  ReturnIntegrityPolicy,
  SaleTotalsReconciler,
  IdempotencyService,
  ExpiredBatchGuard,
  ReturnApprovalPolicy,
  VoidPolicy,
  LoyaltyReversalService,
} from '@packages/domain-sales';
import { StockMovementEvent, StockItem, type StockEventType } from '@packages/domain-inventory';
import {
  BundleDeductionService,
  BatchExpiryGuardService,
  NegativeStockGuardService,
} from '@packages/domain-inventory';
import { Identifier, piastersForQuantity } from '@packages/shared-kernel';
import type { DomainEventPublisher } from '@packages/application-sync';
import {
  OrderRepository,
  ReturnRepository,
  ShiftSessionRepository,
  LoyaltyPort,
  BundleResolutionPort,
  StockMovementEventRepository,
  StockItemRepository,
  BatchRepository,
  DiscountRepository,
  CouponRepository,
  TaxRuleRepository,
  VariantSnapshotPort,
  TaxExemptionReaderPort,
  SalesSettingsPort,
  SaleReconciliationPort,
  SaleReconciliationEntry,
  SaleLineOverridePort,
  CustomerCreditPort,
  InvoiceNumberAllocator,
} from '../ports';
import { DiscountEngine, CartContext } from '@packages/domain-promotions';
import {
  TaxRuleSet,
  TaxCalculationService,
  NATIONAL_ID_EXEMPTIONS,
  buyerIdentityProblems,
  normaliseBuyerIdentity,
  requiresBuyerIdentity,
  type BuyerIdentity,
  type BuyerIdentityProblem,
  type InvoiceKind,
  type TaxMarket,
} from '@packages/domain-tax';

// ─── Shared helpers ──────────────────────────────────────────────────────────

const SALE_EVENT = 'SALE' as const;
const RETURN_EVENT = 'RETURN' as const;

interface StockOpDeps {
  stockMovementRepo: StockMovementEventRepository;
  stockItemRepo: StockItemRepository;
  companyId: string;
  warehouseId: string;
}

async function deductStock(
  deps: StockOpDeps,
  productId: string,
  variantId: string | null,
  batchId: string | null,
  quantity: number,
  referenceType: string,
  referenceId: string,
  eventType: StockEventType = SALE_EVENT,
): Promise<void> {
  if (quantity <= 0) return;
  const event = StockMovementEvent.record({
    companyId: deps.companyId,
    warehouseId: deps.warehouseId,
    productId,
    variantId,
    batchId,
    eventType,
    quantity: -quantity,
    referenceType,
    referenceId,
    occurredAt: new Date().toISOString(),
  });
  await deps.stockMovementRepo.append(event);

  let stockItem = await deps.stockItemRepo.findByWarehouseAndProduct(
    deps.warehouseId,
    productId,
    variantId,
    batchId,
  );
  if (!stockItem) {
    stockItem = StockItem.create({
      companyId: deps.companyId,
      productId,
      variantId,
      warehouseId: deps.warehouseId,
      batchId,
      reorderPoint: 0,
      reorderQuantity: 0,
    });
  }
  NegativeStockGuardService.verify(stockItem.quantityOnHand, quantity, productId, deps.warehouseId);
  stockItem.applyEvent(event);
  await deps.stockItemRepo.save(stockItem);
}

async function restoreStock(
  deps: StockOpDeps,
  productId: string,
  variantId: string | null,
  batchId: string | null,
  quantity: number,
  referenceType: string,
  referenceId: string,
): Promise<void> {
  if (quantity <= 0) return;
  const event = StockMovementEvent.record({
    companyId: deps.companyId,
    warehouseId: deps.warehouseId,
    productId,
    variantId,
    batchId,
    eventType: RETURN_EVENT,
    quantity: quantity,
    referenceType,
    referenceId,
    occurredAt: new Date().toISOString(),
  });
  await deps.stockMovementRepo.append(event);

  let stockItem = await deps.stockItemRepo.findByWarehouseAndProduct(
    deps.warehouseId,
    productId,
    variantId,
    batchId,
  );
  if (!stockItem) {
    stockItem = StockItem.create({
      companyId: deps.companyId,
      productId,
      variantId,
      warehouseId: deps.warehouseId,
      batchId,
      reorderPoint: 0,
      reorderQuantity: 0,
    });
  }
  stockItem.applyEvent(event);
  await deps.stockItemRepo.save(stockItem);
}

function computeLoyaltyPoints(refundAmountPiasters: number): number {
  // 1 point per whole EGP (100 piasters) refunded.
  return Math.floor(refundAmountPiasters / 100);
}

/**
 * A sale whose totals do not add up. Carries the code, the field and a sentence
 * the cashier can act on, so the register can say which figure is wrong and the
 * caller can log it rather than showing a raw failure.
 */
/** A credit sale the shop's own credit rules will not allow. */
export class CreditSaleRefusedError extends Error {
  public constructor(
    public readonly code: 'CREDIT_LIMIT_EXCEEDED' | 'CREDIT_APPROVAL_REQUIRED' | 'CREDIT_NEEDS_CUSTOMER',
    message: string,
  ) {
    super(message);
    this.name = 'CreditSaleRefusedError';
  }
}

export class SaleTotalsError extends Error {
  public constructor(
    public readonly code: string,
    public readonly field: string,
    message: string,
    public readonly detail: Record<string, number | string>,
  ) {
    super(message);
    this.name = 'SaleTotalsError';
  }
}

/**
 * The sale was issued as a standard tax invoice but the buyer is not identified
 * well enough to name on one.
 *
 * Coded rather than free text: the register shows the cashier which field is
 * missing and lets them fill it in at the counter. The sale is refused before
 * any money or stock moves, so a document with a placeholder buyer is never
 * issued and never has to be corrected afterwards.
 */
/**
 * A standard tax invoice was asked for by a shop that is not registered for VAT.
 *
 * The document would carry a tax registration number the shop does not have, and
 * claim a status it was never granted. Refused before the sale, with a code the
 * register can explain.
 */
export class ShopNotVatRegisteredError extends Error {
  public readonly code = 'SHOP_NOT_VAT_REGISTERED';
  public constructor() {
    super('This shop is not registered for VAT, so it cannot issue a standard tax invoice. Record the sale with a sales invoice instead.');
    this.name = 'ShopNotVatRegisteredError';
  }
}

export class BuyerIdentityIncompleteError extends Error {
  public readonly code = 'BUYER_IDENTITY_INCOMPLETE';
  public constructor(public readonly problems: readonly BuyerIdentityProblem[]) {
    super(problems.map((problem) => problem.message).join(' '));
    this.name = 'BuyerIdentityIncompleteError';
  }
}

// ─── CreateSaleCommand ───────────────────────────────────────────────────────

export interface CreateSaleLineInput {
  productVariantId: string;
  productId: string;
  batchId?: string | null;
  isBundle?: boolean;
  quantity: number;
  unitPricePiasters: number;
  discountAmountPiasters?: number;
  taxAmountPiasters?: number;
  costSnapshotPiasters?: number;
  /** The shelf price, when the cashier changed it. Presence means an override. */
  originalUnitPricePiasters?: number;
  /** The scanned quantity, when the cashier changed it. */
  originalQuantity?: number;
  /** Why the price or quantity was changed. */
  overrideReason?: string | null;
  /**
   * Whether this line takes stock out of a warehouse.
   *
   * A shop that sells at tables sells dishes, not the packs behind them: the
   * kitchen took the stock when it cooked, and the bill for the table is not the
   * moment to count it again. A line that moves no stock is also refused no
   * stock guard, which is what lets a restaurant sell without first pretending
   * every dish sits on a shelf. Defaults to true, so every existing caller is
   * unchanged.
   */
  movesStock?: boolean;
}

export interface CreateSalePaymentInput {
  tenderType: TenderType;
  amountPiasters: number;
  providerReference?: string | null;
}

export interface CreateSaleInput {
  companyId: string;
  branchId: string;
  cashierId: string;
  /** The cashier's name as the till shows it, kept on the sale for the print. */
  cashierName?: string | null;
  warehouseId: string;
  clientTxnId: string;
  customerId?: string | null;
  /** The customer's name as the till shows it, kept on the sale for the print. */
  customerName?: string | null;
  shiftSessionId?: string | null;
  lines: CreateSaleLineInput[];
  payments: CreateSalePaymentInput[];
  discountRuleIds?: string[];
  couponCode?: string | null;
  /** Manager who approved a sale beyond the customer's credit limit, when the shop allows that. */
  creditApprovedByUserId?: string | null;
  /**
   * How the document is issued. Absent means a simplified (B2C) invoice, which
   * is what a till sells all day; a standard one names the buyer and is what a
   * business customer needs to deduct the tax.
   */
  invoiceKind?: InvoiceKind;
  /**
   * The buyer's registered identity, resolved from the customer record. The
   * command copies it onto the order rather than storing a reference, so a later
   * edit to the customer cannot change an invoice already issued.
   */
  buyer?: BuyerIdentity | null;
  /** The market whose rule decides what a standard invoice must carry. */
  market?: TaxMarket;
  /**
   * Whether the shop is registered for VAT, from the tenant's own setting.
   *
   * A shop that is not registered cannot issue a standard tax invoice at all;
   * a registered one issues one to a business buyer. Absent is treated as
   * registered so a caller that does not know the setting is not silently
   * refused — the route always passes it.
   */
  shopVatRegistered?: boolean;
  /** The shop's own tax number, so a document cannot name the shop as its buyer. */
  sellerTaxNumber?: string | null;
  /**
   * The table the sale was rung at, on a shop that sells at tables. Copied onto
   * the order so the receipt and a later reprint name the table.
   */
  table?: { id: string; name: string } | null;
}

export interface CreateSaleResult {
  order: Order;
  events: unknown[];
}

export class CreateSaleCommand {
  constructor(
    private readonly orderRepo: OrderRepository,
    private readonly stockMovementRepo: StockMovementEventRepository,
    private readonly stockItemRepo: StockItemRepository,
    private readonly batchRepo: BatchRepository,
    private readonly bundlePort: BundleResolutionPort | null = null,
    private readonly loyaltyPort: LoyaltyPort | null = null,
    private readonly discountRepo: DiscountRepository | null = null,
    private readonly couponRepo: CouponRepository | null = null,
    private readonly taxRuleRepo: TaxRuleRepository | null = null,
    private readonly reconciliation: SaleReconciliationPort | null = null,
    private readonly variantSnapshots: VariantSnapshotPort | null = null,
    private readonly overrideRecorder: SaleLineOverridePort | null = null,
    private readonly settings: SalesSettingsPort = DEFAULT_SALES_SETTINGS,
    private readonly customerCredit: CustomerCreditPort | null = null,
    private readonly taxExemptionReader: TaxExemptionReaderPort | null = null,
    /** The shop's invoice series. Without it the order keeps its id as its number. */
    private readonly invoiceNumbers: InvoiceNumberAllocator | null = null,
  ) {}

  async execute(input: CreateSaleInput): Promise<CreateSaleResult> {
    if (input.lines.length === 0) throw new Error('Sale must contain at least one line');

    // A changed price or quantity is an authority act, not an edit. When the
    // shop has not switched overrides on, the sale stops here with a code the
    // register can explain rather than quietly charging the shelf price.
    const overriddenLines = input.lines.filter(
      (l) => l.originalUnitPricePiasters !== undefined || l.originalQuantity !== undefined,
    );
    if (overriddenLines.length > 0) {
      const enabled = (await this.settings.areLineOverridesEnabled?.(input.companyId)) ?? false;
      if (!enabled) {
        throw new SaleTotalsError(
          'OVERRIDE_NOT_ALLOWED',
          'line',
          'Changing a price or a quantity is switched off for this shop. Ask the owner to enable it in settings.',
          { lines: overriddenLines.length },
        );
      }
    }

    // 1. Idempotency check (BR-SAL-001)
    const existing = await this.orderRepo.findByClientTxnId(input.clientTxnId, input.companyId);
    IdempotencyService.assertUnique(existing, input.clientTxnId);

    // 1b. The document's own rule, before anything moves. A standard tax invoice
    // names the buyer, and the market decides what that takes: a business in
    // Egypt is identified by its registration number, a Saudi buyer by a VAT
    // number or another registered ID. A sale that cannot satisfy the rule is
    // refused here, while the customer is still at the counter, rather than
    // printed with a blank the shop would have to explain to an inspector.
    // What the document is. The shop's registration decides whether a standard
    // tax invoice is possible at all; the buyer decides whether this sale is the
    // business kind. A consumer at a registered shop gets a simplified invoice,
    // which is what both authorities require for a B2C sale, and a business
    // buyer gets a standard one whatever the till's default.
    const buyer = normaliseBuyerIdentity(input.buyer);
    const shopVatRegistered = input.shopVatRegistered ?? true;
    if (input.invoiceKind === 'standard' && !shopVatRegistered) {
      throw new ShopNotVatRegisteredError();
    }
    const buyerIsBusiness = buyer !== null && buyer.type === 'business';
    const invoiceKind: InvoiceKind =
      input.invoiceKind ?? (shopVatRegistered && buyerIsBusiness ? 'standard' : 'simplified');
    if (requiresBuyerIdentity(invoiceKind)) {
      const problems = buyerIdentityProblems(buyer, {
        market: input.market ?? 'EG',
        kind: invoiceKind,
        sellerTaxNumber: input.sellerTaxNumber ?? null,
      });
      if (problems.length > 0) throw new BuyerIdentityIncompleteError(problems);
    }

    // 2. Totals
    // Each line's money comes from the one rounding rule (BR-XCT-009), so a
    // weighed line of 1.25 kg at 3.33 lands on the same piaster here, on the
    // till and on the paper.
    const subtotal = input.lines.reduce(
      (s, l) => s + piastersForQuantity(l.quantity, l.unitPricePiasters),
      0,
    );

    let lineDiscounts: number[] = input.lines.map((l) => l.discountAmountPiasters ?? 0);
    let lineTaxes: number[] = input.lines.map((l) => l.taxAmountPiasters ?? 0);
    // What each line was taxed as, kept beside the amount: a line the shop
    // marked exempt records that fact, not only a zero.
    let lineTreatments: Array<'standard' | 'exempt' | 'zero_rated'> = input.lines.map(
      () => 'standard',
    );
    let lineExemptionCodes: Array<string | null> = input.lines.map(() => null);
    // True once the configured tax rules produced the tax: only then is there a
    // rate for the invoice's own tax figure to disagree with.
    let taxFromRules = false;

    if (this.discountRepo || this.couponRepo || this.taxRuleRepo) {
      if (this.discountRepo && input.discountRuleIds && input.discountRuleIds.length > 0) {
        const activeDiscounts = await this.discountRepo.findByCompany(input.companyId, undefined, true);
        const applicableDiscounts = DiscountEngine.filterApplicable(activeDiscounts);
        const ruleDiscounts = applicableDiscounts.filter((d) => input.discountRuleIds!.includes(d.id));

        const cartContext: CartContext = {
          lines: input.lines.map((l) => ({
            productVariantId: l.productVariantId,
            categoryId: null,
            productId: l.productId,
            quantity: l.quantity,
            unitPricePiasters: l.unitPricePiasters,
          })),
          customerId: input.customerId ?? null,
          customerTierIds: [],
          membershipLevel: null,
          currentDateTime: new Date(),
        };

        const lineDiscountMap = DiscountEngine.evaluateLineItemDiscounts(ruleDiscounts, cartContext);
        lineDiscounts = input.lines.map((_, idx) => {
          const discounts = lineDiscountMap.get(idx) ?? [];
          return discounts.reduce((s, d) => s + d.discountAmountPiasters, 0);
        });
      }

      if (this.couponRepo && input.couponCode) {
        const coupon = await this.couponRepo.findByCode(input.couponCode, input.companyId);
        if (coupon && coupon.isValid()) {
          let discountAmount = 0;
          if (coupon.discountType === 'percentage') {
            discountAmount = Math.round(subtotal * (coupon.amount / 100));
          } else {
            discountAmount = Math.min(coupon.amount, subtotal);
          }
          if (discountAmount > 0) {
            const perLine = Math.round(discountAmount / input.lines.length);
            const firstLineExtra = discountAmount - perLine * input.lines.length;
            lineDiscounts = input.lines.map((_, idx) =>
              idx === 0 ? perLine + firstLineExtra : perLine,
            );
          }
        }
      }

      if (this.taxRuleRepo) {
        const activeTaxRules = await this.taxRuleRepo.findByCompany(input.companyId, { isActive: true });
        const ruleSet = new TaxRuleSet(activeTaxRules);
        const taxService = new TaxCalculationService(ruleSet, 'additive');

        taxFromRules = true;

        // The exemption comes from the product record, not from the caller: a
        // till that claimed an exemption the shop never set would print a tax
        // invoice the shop cannot defend.
        const exemptions = this.taxExemptionReader
          ? await this.taxExemptionReader.findForProducts(
              input.companyId,
              input.lines.map((l) => l.productId),
            )
          : new Map<string, { treatment: 'exempt' | 'zero_rated'; entryCode: string }>();

        const resolved = input.lines.map((l, idx) => {
          const lineSubtotal = piastersForQuantity(l.quantity, l.unitPricePiasters);
          const discountedSubtotal = Math.max(0, lineSubtotal - (lineDiscounts[idx] || 0));
          return taxService.resolveLines([
            {
              productVariantId: l.productVariantId,
              categoryId: null,
              subtotalPiasters: discountedSubtotal,
              exemption: exemptions.get(l.productId) ?? null,
            },
          ])[0];
        });

        lineTaxes = resolved.map((line) => line.taxPiasters);
        lineTreatments = resolved.map((line) => line.treatment);
        lineExemptionCodes = resolved.map((line) => line.exemptionCode);
      }
    }

    // BR-KSA-49: the exemption decides the buyer's identification, so it is
    // checked once the lines have been taxed and the exemption code is known.
    // A private education or healthcare invoice needs the buyer's national ID,
    // even when the buyer holds a VAT number.
    if (requiresBuyerIdentity(invoiceKind) && Array.isArray(lineExemptionCodes)) {
      const narrowing = lineExemptionCodes.find(
        (code) => typeof code === 'string' && NATIONAL_ID_EXEMPTIONS.includes(code),
      );
      if (narrowing) {
        const problems = buyerIdentityProblems(buyer, {
          market: input.market ?? 'EG',
          kind: invoiceKind,
          sellerTaxNumber: input.sellerTaxNumber ?? null,
          exemptionReason: narrowing,
        });
        if (problems.length > 0) throw new BuyerIdentityIncompleteError(problems);
      }
    }

    const discountTotal = lineDiscounts.reduce((s, d) => s + d, 0);
    const taxTotal = lineTaxes.reduce((s, t) => s + t, 0);
    // Deliberately not clamped at zero: a total that would go negative is a
    // reconciliation failure with a message, not a silently corrected bill.
    const computedTotal = subtotal - discountTotal + taxTotal;

    // 3. Totals reconciliation. Runs before anything is written: a sale cannot
    // complete with figures that do not add up, and a cashier never reaches a
    // state where the paper is refused after the customer has paid.
    const verdict = SaleTotalsReconciler.reconcile({
      lines: input.lines.map((l, idx) => ({
        productVariantId: l.productVariantId,
        quantity: l.quantity,
        unitPricePiasters: l.unitPricePiasters,
        discountAmountPiasters: lineDiscounts[idx] ?? 0,
        taxAmountPiasters: lineTaxes[idx] ?? 0,
        costSnapshotPiasters: l.costSnapshotPiasters ?? 0,
      })),
      subtotalPiasters: subtotal,
      discountTotalPiasters: discountTotal,
      taxTotalPiasters: taxTotal,
      grandTotalPiasters: computedTotal,
      expectedTaxPiasters: taxFromRules ? taxTotal : undefined,
    });

    await this.recordReconciliation(input, verdict, verdict.ok ? 'proceeded' : 'blocked');

    if (!verdict.ok) {
      const blocking = verdict.issues.find((i) => i.severity === 'blocking');
      if (blocking) {
        throw new SaleTotalsError(blocking.code, blocking.field, blocking.message, blocking.detail);
      }
    }

    // A one-piaster rounding difference is absorbed deliberately.
    const amountDue = verdict.grandTotalPiasters;

    // 4. Split-tender validation (BR-SAL-003). Nothing to tender only when there
    // is nothing to pay: a giveaway takes no payment.
    if (input.payments.length === 0) {
      if (amountDue > 0) throw new Error('Sale must contain at least one payment');
    } else {
      const tenderResult = TenderValidator.validate(input.payments, amountDue);
      if (tenderResult.isFail()) throw new Error(tenderResult.getError());
    }

    // 3b. A credit sale puts the money on the customer's account. It is posted
    // before anything is written, so a sale the limit refuses leaves no order,
    // no stock movement and no phantom debt behind.
    const creditTendered = input.payments
      .filter((p) => p.tenderType === 'customer_credit')
      .reduce((sum, p) => sum + p.amountPiasters, 0);
    if (creditTendered > 0 && this.customerCredit) {
      if (!input.customerId) {
        throw new CreditSaleRefusedError(
          'CREDIT_NEEDS_CUSTOMER',
          'A sale on account needs a customer: choose the customer this debt belongs to.',
        );
      }
      await this.customerCredit.chargeForSale({
        companyId: input.companyId,
        branchId: input.branchId,
        customerId: input.customerId,
        orderId: input.clientTxnId,
        clientTxnId: input.clientTxnId,
        amountPiasters: creditTendered,
        approvedByUserId: input.creditApprovedByUserId ?? null,
      });
    }

    // 4. Expired batch guard (BR-INV-008)
    for (const line of input.lines) {
      if (line.batchId) {
        const batch = await this.batchRepo.findById(line.batchId);
        if (batch) {
          BatchExpiryGuardService.verify(batch, line.productId);
        } else {
          ExpiredBatchGuard.assertNotExpired(null);
        }
      }
    }

    const deps: StockOpDeps = {
      stockMovementRepo: this.stockMovementRepo,
      stockItemRepo: this.stockItemRepo,
      companyId: input.companyId,
      warehouseId: input.warehouseId,
    };

    // The item's name is taken now, once, and written onto the line. An invoice
    // built later from a live catalogue lookup would rewrite history the first
    // time a shop renames or deletes a product.
    const snapshots = this.variantSnapshots
      ? await this.variantSnapshots.findSnapshots(
          input.companyId,
          input.lines.map((line) => line.productVariantId),
        )
      : new Map();

    const orderLines = input.lines.map((l, idx) => ({
      productVariantId: l.productVariantId,
      batchId: l.batchId ?? null,
      quantity: l.quantity,
      unitPricePiasters: l.unitPricePiasters,
      discountAmountPiasters: lineDiscounts[idx] ?? 0,
      taxAmountPiasters: lineTaxes[idx] ?? 0,
      costSnapshotPiasters: l.costSnapshotPiasters ?? 0,
      productName: snapshots.get(l.productVariantId)?.name,
      sku: snapshots.get(l.productVariantId)?.sku ?? null,
      taxTreatment: lineTreatments[idx] ?? 'standard',
      taxExemptionCode: lineExemptionCodes[idx] ?? null,
    }));

    // 5. Inventory outward movement (bundle-aware, atomic per line)
    for (const line of input.lines) {
      // A line that moves no stock is not counted against a warehouse at all:
      // no movement, no guard. A restaurant's bill for a table is the case this
      // exists for.
      if (line.movesStock === false) continue;
      if (line.isBundle && this.bundlePort) {
        const components = await this.bundlePort.resolveComponents(line.productVariantId);
        const events = BundleDeductionService.toEvents(
          line.quantity,
          input.warehouseId,
          components,
          'Order',
          input.clientTxnId,
        );
        for (const ev of events) {
          await deductStock(
            deps,
            ev.productId,
            ev.variantId,
            null,
            Math.abs(ev.quantity),
            'Order',
            input.clientTxnId,
            ev.eventType,
          );
        }
      } else {
        await deductStock(
          deps,
          line.productId,
          line.productVariantId,
          line.batchId ?? null,
          line.quantity,
          'Order',
          input.clientTxnId,
        );
      }
    }

    // 6. Build + persist order (atomically with lines + payments)
    const order = Order.complete({
      companyId: input.companyId,
      branchId: input.branchId,
      cashierId: input.cashierId,
      cashierName: input.cashierName ?? null,
      customerId: input.customerId ?? null,
      customerName: input.customerName ?? null,
      clientTxnId: input.clientTxnId,
      shiftSessionId: input.shiftSessionId ?? null,
      invoiceKind,
      buyer,
      tableId: input.table?.id ?? null,
      tableName: input.table?.name ?? null,
      subtotalPiasters: subtotal,
      discountTotalPiasters: discountTotal,
      taxTotalPiasters: taxTotal,
      grandTotalPiasters: amountDue,
      lines: orderLines,
      payments: input.payments.map((p) => ({
        tenderType: p.tenderType as TenderType,
        amountPiasters: p.amountPiasters,
        providerReference: p.providerReference ?? null,
      })),
    });
    // The number the customer reads comes from the shop's own series, allocated
    // once the sale is known to be complete: a gap in an invoice series is a
    // question at an audit, so a refused sale must not consume a number.
    if (this.invoiceNumbers) {
      order.assignInvoiceNumber(
        await this.invoiceNumbers.next({
          companyId: order.companyId,
          branchId: order.branchId,
          at: new Date(order.createdAt),
        }),
      );
    }
    await this.orderRepo.save(order);

    // Every override is written after the sale is durable, and never merged into
    // the line: the original value stays in the record even if the line is
    // edited again, so the history reads in order.
    for (const [idx, line] of input.lines.entries()) {
      const orderLine = order.lines[idx];
      const occurredAt = new Date().toISOString();
      const record = async (
        field: 'unit_price' | 'quantity',
        originalValue: number,
        newValue: number,
      ): Promise<void> => {
        if (!this.overrideRecorder) return;
        await this.overrideRecorder.append({
          id: Identifier.generate(),
          companyId: input.companyId,
          branchId: input.branchId,
          orderId: order.id,
          clientTxnId: input.clientTxnId,
          productVariantId: line.productVariantId,
          field,
          originalValue,
          newValue,
          overriddenByUserId: input.cashierId,
          reason: line.overrideReason ?? null,
          occurredAt,
        });
      };
      if (line.originalUnitPricePiasters !== undefined) {
        await record('unit_price', line.originalUnitPricePiasters, orderLine.unitPricePiasters);
      }
      if (line.originalQuantity !== undefined) {
        await record('quantity', line.originalQuantity, orderLine.quantity);
      }
    }

    const events: unknown[] = [
      new OrderCompleted({
        orderId: order.id,
        companyId: order.companyId,
        branchId: order.branchId,
        cashierId: order.cashierId,
        customerId: order.customerId,
        grandTotalPiasters: order.grandTotalPiasters,
        clientTxnId: order.clientTxnId,
      }),
    ];

    // 7. Loyalty accrual (Phase 08) — fire-and-forget, non-blocking
    if (order.customerId && this.loyaltyPort) {
      try {
        await this.loyaltyPort.accrueOnSale({
          orderId: order.id,
          customerId: order.customerId,
          grandTotalPiasters: order.grandTotalPiasters,
        });
      } catch {
        // loyalty failure must not block sale completion
      }
    }

    return { order, events };
  }

  /**
   * Layer three: the reconciliation is recorded, not printed. A blocked attempt
   * carries the sale's identity and the four figures so it can be investigated;
   * a proceeded sale carries its notes (rounding absorbed, exempt lines, unknown
   * cost) so the books explain themselves later.
   */
  private async recordReconciliation(
    input: CreateSaleInput,
    verdict: { issues: SaleReconciliationEntry['issues']; grandTotalPiasters: number },
    outcome: 'proceeded' | 'blocked',
  ): Promise<void> {
    if (!this.reconciliation) return;
    try {
      await this.reconciliation.record({
        companyId: input.companyId,
        branchId: input.branchId,
        cashierId: input.cashierId,
        clientTxnId: input.clientTxnId,
        outcome,
        subtotalPiasters: input.lines.reduce(
          (s, l) => s + piastersForQuantity(l.quantity, l.unitPricePiasters),
          0,
        ),
        discountTotalPiasters: input.lines.reduce((s, l) => s + (l.discountAmountPiasters ?? 0), 0),
        taxTotalPiasters: input.lines.reduce((s, l) => s + (l.taxAmountPiasters ?? 0), 0),
        grandTotalPiasters: verdict.grandTotalPiasters,
        issues: verdict.issues,
        recordedAt: new Date().toISOString(),
      });
    } catch {
      // Diagnostics must never be the reason a sale fails.
    }
  }
}

// ─── ProcessReturnCommand ────────────────────────────────────────────────────

export interface ProcessReturnLineInput {
  /** The order line coming back. Everything else is derived from the sale. */
  orderLineId: string;
  returnQuantity: number;
  /** Batch the goods came from, when the sale recorded one. */
  batchId?: string | null;
}

export interface ProcessReturnInput {
  companyId: string;
  orderId: string;
  returnedByUserId: string;
  reason: string;
  warehouseId: string;
  lines: ProcessReturnLineInput[];
  refundMethod?: RefundMethod;
}

export interface ProcessReturnResult {
  returnEntity: Return;
  autoApproved: boolean;
}

/**
 * Company settings the return flow needs. The refund approval threshold is a
 * control on the person asking for the refund, so it is read from the company's
 * configuration on the server and never from the request.
 */
export const DEFAULT_SALES_SETTINGS: SalesSettingsPort = {
  // Fail closed: with no configuration, every refund needs approval.
  getRefundApprovalThresholdPiasters: () => Promise.resolve(0),
};

export class ProcessReturnCommand {
  constructor(
    private readonly orderRepo: OrderRepository,
    private readonly returnRepo: ReturnRepository,
    private readonly stockMovementRepo: StockMovementEventRepository,
    private readonly stockItemRepo: StockItemRepository,
    private readonly loyaltyPort: LoyaltyPort | null,
    private readonly eventPublisher: DomainEventPublisher | null = null,
    private readonly settings: SalesSettingsPort = DEFAULT_SALES_SETTINGS,
  ) {}

  async execute(input: ProcessReturnInput): Promise<ProcessReturnResult> {
    const order = await this.orderRepo.findById(input.orderId, input.companyId);
    if (!order) throw new Error(`Order ${input.orderId} not found`);
    if (order.status !== 'completed' && order.status !== 'partially_returned') {
      throw new Error(
        `Order ${order.id} is "${order.status}"; only a completed sale can be returned`,
      );
    }

    const priorReturns = await this.returnRepo.findByOrder(order.id);
    const priorLines = priorReturns.flatMap((r) =>
      r.lines.map((l) => ({
        originalOrderLineId: l.originalOrderLineId,
        quantity: l.quantity,
        status: r.status,
      })),
    );

    // Derive every line from the sale. The request says which line and how many
    // units; the money comes from what the customer actually paid.
    const resolved = input.lines.map((requested) => {
      const line = order.lines.find((l) => l.id === requested.orderLineId);
      if (!line) {
        throw new Error(
          `Order ${order.id} has no line "${requested.orderLineId}"; a return can only reference what was sold`,
        );
      }
      const remaining = ReturnIntegrityPolicy.refundableQuantity(line, priorLines);
      if (requested.returnQuantity > remaining) {
        throw new Error(
          `Cannot return ${requested.returnQuantity} of line ${line.id}: ${line.quantity} were sold and ${line.quantity - remaining} already returned, so ${remaining} remain`,
        );
      }
      return {
        line,
        quantity: requested.returnQuantity,
        batchId: requested.batchId ?? line.batchId,
        refundAmountPiasters: ReturnIntegrityPolicy.refundForQuantity(line, requested.returnQuantity),
      };
    });

    const refundTotal = resolved.reduce((sum, r) => sum + r.refundAmountPiasters, 0);

    const originalTenders = order.payments.map((p) => p.tenderType);
    const refundMethod: RefundMethod =
      input.refundMethod ??
      (originalTenders.length === 1 ? originalTenders[0] : 'store_credit');
    ReturnIntegrityPolicy.assertRefundMethod(refundMethod, originalTenders);

    const thresholdPiasters = await this.settings.getRefundApprovalThresholdPiasters(input.companyId);
    const decision = ReturnApprovalPolicy.decide(refundTotal, thresholdPiasters);
    const autoApproved = decision === 'auto_approve';

    const returnEntity = Return.create({
      companyId: input.companyId,
      originalOrderId: order.id,
      returnedByUserId: input.returnedByUserId,
      reason: input.reason,
      refundMethod,
      status: autoApproved ? 'approved' : 'pending_approval',
      refundAmountPiasters: refundTotal,
    });
    for (const r of resolved) {
      returnEntity.addLine(
        ReturnLine.create({
          returnId: returnEntity.id,
          originalOrderLineId: r.line.id,
          productVariantId: r.line.productVariantId,
          batchId: r.batchId,
          quantity: r.quantity,
          refundAmountPiasters: r.refundAmountPiasters,
          // Copied from the order line the refund is against, so a credit note
          // names what came back in the words of the day it was sold.
          productName: r.line.productName,
          sku: r.line.sku,
        }),
      );
    }
    await this.returnRepo.save(returnEntity);

    if (autoApproved) {
      await this.applyApprovedReturn(order, returnEntity, input);
    }

    order.addReturn(returnEntity);
    await this.orderRepo.save(order);

    // Both the return and the order are committed, so the event can be published.
    // ReturnRequested is the event Event_Catalog.md names for this transition.
    if (this.eventPublisher) {
      await this.eventPublisher.publish(
        [
          new ReturnRequested({
            returnId: returnEntity.id,
            companyId: order.companyId,
            originalOrderId: order.id,
            refundAmountPiasters: refundTotal,
            status: returnEntity.status,
          }),
        ],
        input.companyId,
      );
    }

    return { returnEntity, autoApproved };
  }

  private async applyApprovedReturn(
    order: Order,
    returnEntity: Return,
    input: ProcessReturnInput,
  ): Promise<void> {
    const deps: StockOpDeps = {
      stockMovementRepo: this.stockMovementRepo,
      stockItemRepo: this.stockItemRepo,
      companyId: input.companyId,
      warehouseId: input.warehouseId,
    };
    for (const line of returnEntity.lines) {
      // find original product mapping from order lines
      const orig = order.lines.find((l) => l.id === line.originalOrderLineId);
      const productId = orig?.productVariantId ?? line.productVariantId;
      await restoreStock(
        deps,
        productId,
        line.productVariantId,
        line.batchId,
        line.quantity,
        'Return',
        returnEntity.id,
      );
    }

    // Loyalty reversal (BR-SAL-007)
    if (order.customerId && this.loyaltyPort) {
      const points = computeLoyaltyPoints(returnEntity.refundAmountPiasters);
      const cmd = LoyaltyReversalService.buildReversalCommand({
        returnId: returnEntity.id,
        customerId: order.customerId,
        originalOrderId: order.id,
        pointsToReverse: points,
      });
      try {
        await this.loyaltyPort.reverseOnReturn({
          returnId: cmd.returnId,
          customerId: cmd.customerId ?? order.customerId,
          originalOrderId: cmd.originalOrderId,
          pointsToReverse: cmd.pointsToReverse,
        });
      } catch {
        // reversal failure is logged upstream but must not block return approval
      }
    }
  }
}

// ─── ApproveReturnCommand ─────────────────────────────────────────────────────

export interface ApproveReturnInput {
  companyId: string;
  orderId: string;
  returnId: string;
  approvedByUserId: string;
  warehouseId: string;
}

export class ApproveReturnCommand {
  constructor(
    private readonly orderRepo: OrderRepository,
    private readonly returnRepo: ReturnRepository,
    private readonly stockMovementRepo: StockMovementEventRepository,
    private readonly stockItemRepo: StockItemRepository,
    private readonly loyaltyPort: LoyaltyPort | null,
  ) {}

  async execute(input: ApproveReturnInput): Promise<Return> {
    const returnEntity = await this.returnRepo.findById(input.returnId);
    if (!returnEntity) throw new Error(`Return ${input.returnId} not found`);
    if (returnEntity.status !== 'pending_approval')
      throw new Error('Return is not pending approval');

    const order = await this.orderRepo.findById(input.orderId, input.companyId);
    if (!order) throw new Error(`Order ${input.orderId} not found`);

    returnEntity.approve(input.approvedByUserId);

    const deps: StockOpDeps = {
      stockMovementRepo: this.stockMovementRepo,
      stockItemRepo: this.stockItemRepo,
      companyId: input.companyId,
      warehouseId: input.warehouseId,
    };
    for (const line of returnEntity.lines) {
      const orig = order.lines.find((l) => l.id === line.originalOrderLineId);
      const productId = orig?.productVariantId ?? line.productVariantId;
      await restoreStock(
        deps,
        productId,
        line.productVariantId,
        line.batchId,
        line.quantity,
        'Return',
        returnEntity.id,
      );
    }

    if (order.customerId && this.loyaltyPort) {
      const points = computeLoyaltyPoints(returnEntity.refundAmountPiasters);
      await this.loyaltyPort.reverseOnReturn({
        returnId: returnEntity.id,
        customerId: order.customerId,
        originalOrderId: order.id,
        pointsToReverse: points,
      });
    }

    await this.returnRepo.save(returnEntity);

    order.addReturn(returnEntity);
    await this.orderRepo.save(order);

    return returnEntity;
  }
}

// ─── RejectReturnCommand ─────────────────────────────────────────────────────

export interface RejectReturnInput {
  companyId: string;
  orderId: string;
  returnId: string;
  rejectedByUserId: string;
}

export class RejectReturnCommand {
  constructor(private readonly returnRepo: ReturnRepository) {}

  async execute(input: RejectReturnInput): Promise<Return> {
    const returnEntity = await this.returnRepo.findById(input.returnId);
    if (!returnEntity) throw new Error(`Return ${input.returnId} not found`);
    returnEntity.reject();
    await this.returnRepo.save(returnEntity);
    return returnEntity;
  }
}

// ─── VoidSaleCommand ──────────────────────────────────────────────────────────

export interface VoidSaleInput {
  companyId: string;
  orderId: string;
  voidedByUserId: string;
  reason: string;
  currentShiftSessionId: string | null;
  warehouseId: string;
}

export class VoidSaleCommand {
  constructor(
    private readonly orderRepo: OrderRepository,
    private readonly stockMovementRepo: StockMovementEventRepository,
    private readonly stockItemRepo: StockItemRepository,
    private readonly loyaltyPort: LoyaltyPort | null,
  ) {}

  async execute(input: VoidSaleInput): Promise<Order> {
    const order = await this.orderRepo.findById(input.orderId, input.companyId);
    if (!order) throw new Error(`Order ${input.orderId} not found`);

    // Same-session restriction (BR-SAL-006)
    VoidPolicy.assertSameSession(order.shiftSessionId, input.currentShiftSessionId);

    order.void(input.reason, input.currentShiftSessionId);

    // Reverse inventory outward events (SALE -> RETURN)
    const deps: StockOpDeps = {
      stockMovementRepo: this.stockMovementRepo,
      stockItemRepo: this.stockItemRepo,
      companyId: input.companyId,
      warehouseId: input.warehouseId,
    };
    for (const line of order.lines) {
      await restoreStock(
        deps,
        line.productVariantId,
        line.productVariantId,
        line.batchId,
        line.quantity,
        'Order',
        order.id,
      );
    }

    // Reverse loyalty accrual
    if (order.customerId && this.loyaltyPort) {
      await this.loyaltyPort.reverseOnReturn({
        returnId: order.id,
        customerId: order.customerId,
        originalOrderId: order.id,
        pointsToReverse: computeLoyaltyPoints(order.grandTotalPiasters),
      });
    }

    await this.orderRepo.save(order);
    return order;
  }
}

// ─── OpenDrawerSessionCommand ────────────────────────────────────────────────

export interface OpenDrawerSessionInput {
  companyId: string;
  branchId: string;
  cashierId: string;
}

export class OpenDrawerSessionCommand {
  async execute(input: OpenDrawerSessionInput): Promise<CashDrawerOpened> {
    return new CashDrawerOpened({
      drawerSessionId: Identifier.generate(),
      branchId: input.branchId,
      cashierId: input.cashierId,
      trigger: 'manager_no_sale',
    });
  }
}

// ─── OpenShiftCommand ────────────────────────────────────────────────────────

export interface OpenShiftInput {
  companyId: string;
  branchId: string;
  cashierId: string;
  openingCashPiasters: number;
}

export class OpenShiftCommand {
  constructor(private readonly shiftRepo: ShiftSessionRepository) {}

  async execute(input: OpenShiftInput): Promise<ShiftSession> {
    const open = await this.shiftRepo.findOpenForCashier(
      input.companyId,
      input.branchId,
      input.cashierId,
    );
    if (open) throw new Error('A shift session is already open for this cashier');

    const session = ShiftSession.open({
      companyId: input.companyId,
      branchId: input.branchId,
      cashierId: input.cashierId,
      openingCashPiasters: input.openingCashPiasters,
    });
    await this.shiftRepo.save(session);
    return session;
  }
}

// ─── CloseShiftCommand ───────────────────────────────────────────────────────

export interface CloseShiftInput {
  companyId: string;
  branchId: string;
  cashierId: string;
  shiftSessionId: string;
  closingCashPiasters: number;
}

export class CloseShiftCommand {
  constructor(private readonly shiftRepo: ShiftSessionRepository) {}

  async execute(input: CloseShiftInput): Promise<ShiftSession> {
    const session = await this.shiftRepo.findById(input.shiftSessionId);
    if (!session) throw new Error(`Shift session ${input.shiftSessionId} not found`);
    if (session.status !== 'open') throw new Error('Shift session is not open');
    if (session.cashierId !== input.cashierId)
      throw new Error('Shift session belongs to a different cashier');

    session.close(input.closingCashPiasters);
    await this.shiftRepo.save(session);
    return session;
  }
}

// ─── GetOrderQuery ───────────────────────────────────────────────────────────

export interface GetOrderQueryInput {
  companyId: string;
  orderId: string;
}

export class GetOrderQuery {
  constructor(private readonly orderRepo: OrderRepository) {}

  async execute(input: GetOrderQueryInput): Promise<Order | null> {
    return this.orderRepo.findById(input.orderId, input.companyId);
  }
}

// ─── GetShiftSummaryQuery ────────────────────────────────────────────────────

export interface ShiftSummaryLine {
  tenderType: string;
  count: number;
  totalPiasters: number;
}

export interface GetShiftSummaryResult {
  shiftSessionId: string;
  openedAt: string;
  closedAt: string | null;
  openingCashPiasters: number;
  closingCashPiasters: number | null;
  salesCount: number;
  salesTotalPiasters: number;
  returnsCount: number;
  returnsTotalPiasters: number;
  netTotalPiasters: number;
  paymentsByTender: ShiftSummaryLine[];
}

export interface GetShiftSummaryInput {
  companyId: string;
  branchId: string;
  cashierId: string;
  shiftSessionId?: string;
}

export class GetShiftSummaryQuery {
  constructor(
    private readonly shiftRepo: ShiftSessionRepository,
    private readonly orderRepo: OrderRepository,
    private readonly returnRepo: ReturnRepository,
  ) {}

  async execute(input: GetShiftSummaryInput): Promise<GetShiftSummaryResult> {
    const session = input.shiftSessionId
      ? await this.shiftRepo.findById(input.shiftSessionId)
      : await this.shiftRepo.findOpenForCashier(input.companyId, input.branchId, input.cashierId);
    if (!session) throw new Error('No active shift session found for cashier');

    const orders = await this.orderRepo.findByShiftSession(session.id);
    const completed = orders.filter((o) => o.status === 'completed');

    const tenderMap = new Map<string, ShiftSummaryLine>();
    let salesTotal = 0;
    for (const o of completed) {
      salesTotal += o.grandTotalPiasters;
      for (const p of o.payments) {
        const key = p.tenderType;
        const entry = tenderMap.get(key) ?? { tenderType: key, count: 0, totalPiasters: 0 };
        entry.count += 1;
        entry.totalPiasters += p.amountPiasters;
        tenderMap.set(key, entry);
      }
    }

    let returnsTotal = 0;
    let returnsCount = 0;
    for (const o of orders) {
      const returns = await this.returnRepo.findByOrder(o.id);
      for (const r of returns) {
        if (r.status === 'approved') {
          returnsTotal += r.refundAmountPiasters;
          returnsCount += 1;
        }
      }
    }

    return {
      shiftSessionId: session.id,
      openedAt: session.openedAt,
      closedAt: session.closedAt,
      openingCashPiasters: session.openingCashPiasters,
      closingCashPiasters: session.closingCashPiasters,
      salesCount: completed.length,
      salesTotalPiasters: salesTotal,
      returnsCount,
      returnsTotalPiasters: returnsTotal,
      netTotalPiasters: salesTotal - returnsTotal,
      paymentsByTender: [...tenderMap.values()],
    };
  }
}

export type {
  OrderRepository,
  ReturnRepository,
  ShiftSessionRepository,
  LoyaltyPort,
  BundleResolutionPort,
};
export * from './quote';
