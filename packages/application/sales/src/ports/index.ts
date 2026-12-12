import {
  Order,
  Return,
  ShiftSession,
  Payment,
  PaymentMethod,
  PaymentTransaction,
  TenderType,
  PaymentTransactionStatus,
  DiningTable,
  RestaurantTicket,
} from '@packages/domain-sales';
import {
  StockMovementEventRepository,
  StockItemRepository,
  BatchRepository,
  WarehouseRepository,
} from '@packages/application-inventory';
import { DiscountRepository } from '@packages/application-promotions';
import { CouponRepository } from '@packages/application-promotions';
import { TaxRuleRepository } from '@packages/application-tax';

export type { StockMovementEventRepository, StockItemRepository, BatchRepository, WarehouseRepository };

export interface OrderFilter {
  branchId?: string;
  cashierId?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
}

export interface OrderRepository {
  findById(id: string, companyId: string): Promise<Order | null>;
  findByClientTxnId(clientTxnId: string, companyId: string): Promise<Order | null>;
  findByCompany(companyId: string, filter?: OrderFilter): Promise<Order[]>;
  findByShiftSession(shiftSessionId: string): Promise<Order[]>;
  save(order: Order): Promise<void>;
}

/**
 * The shop's invoice numbers.
 *
 * A fiscal document carries a number from a series, sequential and without gaps,
 * and the customer reads that number, not an internal id. Allocation is atomic per
 * company and branch, so two tills completing a sale in the same moment never take
 * the same number.
 */
export interface InvoiceNumberAllocator {
  next(input: { companyId: string; branchId: string; at: Date }): Promise<string>;
}

export interface ReturnRepository {
  findById(id: string): Promise<Return | null>;
  findByOrder(orderId: string): Promise<Return[]>;
  findPendingApproval(companyId: string): Promise<Return[]>;
  save(returnEntity: Return): Promise<void>;
}

export interface ShiftSessionRepository {
  findById(id: string): Promise<ShiftSession | null>;
  findOpenForCashier(companyId: string, branchId: string, cashierId: string): Promise<ShiftSession | null>;
  findByCashier(companyId: string, cashierId: string): Promise<ShiftSession[]>;
  save(session: ShiftSession): Promise<void>;
}

/**
 * Company settings the sale and return flows read on the server. Anything that
 * controls the person making the request (a refund approval threshold) belongs
 * here, never in the request body.
 */
/**
 * Where a sale's totals reconciliation is recorded. Every attempt, blocked or
 * not, is written with the sale's identity and the four figures, so a dispute
 * can be investigated instead of vanishing into a console.
 */
export interface SaleReconciliationEntry {
  companyId: string;
  branchId: string;
  cashierId: string;
  clientTxnId: string;
  outcome: 'proceeded' | 'blocked';
  subtotalPiasters: number;
  discountTotalPiasters: number;
  taxTotalPiasters: number;
  grandTotalPiasters: number;
  issues: Array<{
    code: string;
    severity: 'blocking' | 'note';
    field: string;
    message: string;
    detail: Record<string, number | string>;
  }>;
  recordedAt: string;
}

export interface SaleReconciliationPort {
  record(entry: SaleReconciliationEntry): Promise<void>;
}

export interface SalesSettingsPort {
  getRefundApprovalThresholdPiasters(companyId: string): Promise<number>;
  /**
   * Whether a cashier may change a price or a quantity on the sale screen.
   * Optional so a settings source that predates the switch keeps working; when
   * it is absent, overrides are not allowed.
   */
  areLineOverridesEnabled?(companyId: string): Promise<boolean>;
}

/** One change a cashier made to a sale line, kept forever. */
export interface SaleLineOverrideRecord {
  id: string;
  companyId: string;
  branchId: string;
  orderId: string;
  clientTxnId: string;
  productVariantId: string;
  field: 'unit_price' | 'quantity';
  originalValue: number;
  newValue: number;
  overriddenByUserId: string;
  reason: string | null;
  occurredAt: string;
}

/** A charge put on a customer's account by a sale. */
export interface CreditSaleChargeInput {
  companyId: string;
  branchId: string;
  customerId: string;
  orderId: string;
  clientTxnId: string;
  amountPiasters: number;
  approvedByUserId?: string | null;
  dueDate?: string | null;
}

/**
 * Puts a credit sale on the customer's account, enforcing the limit on the way.
 *
 * The port is the whole transaction from the sale's point of view: either the
 * charge is recorded and the sale may proceed, or it refuses with a code and the
 * sale does not happen. A charge that is not recorded is a shop giving goods
 * away.
 */
export interface CustomerCreditPort {
  chargeForSale(input: CreditSaleChargeInput): Promise<{ balancePiasters: number; limitPiasters: number }>;
}

export interface SaleLineOverridePort {
  append(record: SaleLineOverrideRecord): Promise<void>;
}

export interface PaymentTransactionRepository {
  findById(id: string): Promise<PaymentTransaction | null>;
  findByOrder(orderId: string): Promise<PaymentTransaction[]>;
  findByCompanyAndDateRange(companyId: string, from: string, to: string): Promise<PaymentTransaction[]>;
  save(transaction: PaymentTransaction): Promise<void>;
}

export interface PaymentMethodRepository {
  findByCompany(companyId: string): Promise<PaymentMethod[]>;
  findById(id: string): Promise<PaymentMethod | null>;
  save(method: PaymentMethod): Promise<void>;
}

/**
 * LoyaltyPort bridges to the CRM / loyalty bounded context (Phase 08).
 * Implementations accrue points on sale and reverse them on approved return.
 */
export interface LoyaltyPort {
  accrueOnSale(params: {
    orderId: string;
    customerId: string;
    grandTotalPiasters: number;
  }): Promise<void>;
  reverseOnReturn(params: {
    returnId: string;
    customerId: string;
    originalOrderId: string;
    pointsToReverse: number;
  }): Promise<void>;
}

/**
 * BundleResolutionPort resolves a bundle product into its component products so
 * that stock can be deducted for each component atomically (BR-SAL-008).
 */
export interface BundleResolutionPort {
  resolveComponents(productVariantId: string): Promise<
    Array<{ productId: string; variantId: string | null; quantity: number; deductionRatio: number }>
  >;
}

/** Result returned by every print attempt (Hardware.md §2). */
export interface PrintResult {
  /** True when the physical (or simulated) print succeeded. */
  success: boolean;
  /** True when the caller should show a digital receipt instead. */
  fallbackRequired: boolean;
}

/** Runtime status of a receipt printer (Hardware.md §2). */
export interface PrinterStatus {
  connected: boolean;
  isNoop: boolean;
  reason?: string;
}

/** Language-agnostic payload produced by the application/UI layer. */
export interface ReceiptPayload {
  orderId: string;
  lines: Array<{ name: string; qty: number; unitPricePiasters: number }>;
  grandTotalPiasters: number;
  companyName: string;
  branchName: string;
  cashierId: string;
  taxPiasters?: number;
  discountPiasters?: number;
  /** Egyptian tax registration number, printed on the receipt footer. */
  taxRegistrationNumber?: string;
  /** 'ar' switches the template to RTL + Arabic code page (Hardware.md §2). */
  language?: 'ar' | 'en';
  /**
   * The tenant's receipt font and size, as the print service should render them.
   * The client reads them from its tenant (`GET /v1/settings/receipt`) and passes
   * them in; a payload without them prints the way receipts always have.
   */
  format?: ReceiptFormat;
  createdAt?: string;
}

/** How the tenant wants its receipts printed (ReceiptSettings, ESC/POS terms). */
export interface ReceiptFormat {
  /** ESC/POS font face: A is the printer's default, B its condensed face. */
  fontFamily: 'A' | 'B';
  /** Character height multiplier, width left at 1. */
  fontSize: 1 | 2 | 3;
}

/** Port: ReceiptPrinter — implemented in infrastructure/hardware */
export interface ReceiptPrinter {
  print(receipt: ReceiptPayload): Promise<PrintResult>;
  /** Prints a self-test slip; same result contract as print(). */
  testPrint(): Promise<PrintResult>;
  /** Reports connectivity so the UI can surface a status badge. */
  getStatus(): Promise<PrinterStatus>;
  isAvailable(): Promise<boolean>;
}

/** Result of a cash-drawer open pulse (Hardware.md §4). */
export interface DrawerResult {
  success: boolean;
}

/** Runtime status of a cash drawer (Hardware.md §4). */
export interface DrawerStatus {
  connected: boolean;
  isNoop: boolean;
  reason?: string;
}

/** Port: CashDrawer — implemented in infrastructure/hardware */
export interface CashDrawer {
  open(): Promise<DrawerResult>;
  getStatus(): Promise<DrawerStatus>;
}

/**
 * BarcodeScanner surfaces a decoded scan as a ScanResult. The scanner adapter's
 * only job is to surface the decoded value; checksum validation and duplicate
 * detection happen at the UI/application layer (Hardware.md §3).
 */
export type Unsubscribe = () => void;

export interface ScanResult {
  code: string;
  timestamp: number;
}

export interface ScanOptions {
  /** Keystroke prefixes that mark the start of a HID wedge scan. */
  prefixes?: string[];
  /** Keystroke suffixes that terminate a HID wedge scan (default: Enter). */
  suffixes?: string[];
  /** Auto-stop after this many ms of inactivity. */
  timeoutMs?: number;
}

export interface BarcodeScanner {
  startScan(options?: ScanOptions): void;
  stopScan(): void;
  onScanResult(callback: (result: ScanResult) => void): Unsubscribe;
}

/** A single weight reading from a scale (Hardware.md §5). */
export interface WeightReading {
  grams: number;
  unit: string;
  /** Stable readings are the only ones a sale should accept (BR-HW-004). */
  isStable: boolean;
}

/** Port: Scale — implemented in infrastructure/hardware */
export interface Scale {
  /** Returns the latest reading, or null when the scale is disconnected. */
  readWeight(): Promise<WeightReading | null>;
  tare(): Promise<void>;
  getStatus(): Promise<{ connected: boolean; isNoop: boolean }>;
}

export type {
  Order,
  Return,
  ShiftSession,
  Payment,
  PaymentMethod,
  PaymentTransaction,
  TenderType,
  PaymentTransactionStatus,
};

export type { DiscountRepository, CouponRepository, TaxRuleRepository };

/**
 * The item as it was when the sale happened.
 *
 * The sale path asks for this once per sale, at the moment of sale, and writes the
 * answer onto the order line. Nothing downstream looks a product up again: a tax
 * invoice must say what the customer bought, not what the catalogue says today.
 */
export interface VariantSnapshot {
  readonly variantId: string;
  readonly name: string;
  readonly sku: string | null;
}

export interface VariantSnapshotPort {
  findSnapshots(companyId: string, variantIds: readonly string[]): Promise<Map<string, VariantSnapshot>>;
}

// ─── Tax exemption (Phase 11 extension) ──────────────────────────────────────

/**
 * Reads the exemption a product carries today, for the sale path.
 *
 * The sale asks the product record rather than the till, so a client cannot
 * claim an exemption the shop never set. The answer is snapshotted onto the
 * order line and never consulted again for that sale.
 */
export interface TaxExemptionReaderPort {
  findForProducts(
    companyId: string,
    productIds: string[],
  ): Promise<Map<string, { treatment: 'exempt' | 'zero_rated'; entryCode: string }>>;
}

// ─── Restaurant: the floor and its tickets ───────────────────────────────────

/**
 * The tables on a shop's floor.
 *
 * Small on purpose: a table is furniture the owner sets up once and renames
 * occasionally. What matters is that it is stored, so the rule that a table holds
 * one open ticket can be enforced against something durable rather than against
 * whatever one screen happens to remember.
 */
export interface DiningTableRepository {
  findById(id: string, companyId: string): Promise<DiningTable | null>;
  findByBranch(companyId: string, branchId: string): Promise<DiningTable[]>;
  save(table: DiningTable): Promise<void>;
}

/**
 * The tickets a restaurant has open, and the ones it has closed.
 *
 * A closed ticket is kept rather than deleted: it names the sale it became, and
 * that link is what lets a person answer "which table was this bill for?" months
 * later without re-reading a receipt.
 */
export interface RestaurantTicketRepository {
  findById(id: string, companyId: string): Promise<RestaurantTicket | null>;
  /** The ticket open on a table, or null. At most one can exist. */
  findOpenByTable(companyId: string, tableId: string): Promise<RestaurantTicket | null>;
  findOpenByBranch(companyId: string, branchId: string): Promise<RestaurantTicket[]>;
  save(ticket: RestaurantTicket): Promise<void>;
}
