import { Identifier } from '@packages/shared-kernel';
import type { TenderType } from '../value-objects';

/**
 * An invoice the till has started and not yet closed.
 *
 * Until this existed the register held exactly one cart, in the screen's own
 * state: a second customer meant either losing the first basket or ringing it up
 * half finished, and a reload lost it either way. An open invoice is that cart
 * made durable. Several can be open at once, each belongs to a branch and a
 * cashier, and each survives a reload because it is written to the device.
 *
 * What it deliberately is not (Business_Rules.md BR-SAL-013):
 *
 * - **Not a sale.** It moves no stock, books no revenue and writes no ledger
 *   entry. Nothing has been sold until it closes.
 * - **No invoice number.** The number comes from the shop's own series at
 *   completion, through the allocator every sale already uses. A cart that took a
 *   number and was then abandoned would leave a gap in a sequence the tax
 *   authority reads, so the number is taken at the last possible moment.
 * - **No tax figure.** Tax is the sale's: the server computes it from the
 *   configured rule when the invoice completes. A figure kept here would be a
 *   guess that the printed document would then have to reconcile with
 *   (Printing.md §1.4).
 *
 * Every function here is pure and returns a new invoice: the till keeps the
 * previous state until it is replaced, so a rejected completion cannot leave the
 * screen holding a half-applied edit.
 */
export interface OpenInvoiceLine {
  /** Identity of the line inside this invoice; edits and removals address it. */
  key: string;
  productVariantId: string;
  productId: string;
  /** The name the cashier rang. Printed if the invoice completes. */
  name: string;
  unitPricePiasters: number;
  quantity: number;
  /** Discount on the line as a whole, in piasters, never more than the line. */
  discountPiasters: number;
}

export interface OpenInvoicePayment {
  tenderType: TenderType;
  amountPiasters: number;
}

export interface OpenInvoice {
  /** Local identity, unique on this device. Not a document number. */
  id: string;
  companyId: string | null;
  branchId: string;
  cashierId: string;
  /** The shift the invoice was started in, so a close can name it. */
  shiftSessionId: string | null;
  customerId: string | null;
  customerName: string | null;
  /** When the cashier started it, ISO-8601. The list shows it. */
  startedAt: string;
  updatedAt: string;
  lines: OpenInvoiceLine[];
  payments: OpenInvoicePayment[];
}

export interface OpenInvoiceTotals {
  subtotalPiasters: number;
  discountPiasters: number;
  /** Never below zero: a discount cannot make the customer owed money. */
  grandTotalPiasters: number;
  paidPiasters: number;
  /** What the customer still owes, zero once the invoice is covered. */
  duePiasters: number;
  /** What the cashier hands back. Change is not revenue and is not a ledger line. */
  changePiasters: number;
  lineCount: number;
  quantityCount: number;
}

/** One row of the list a cashier picks from, and of the shift-close guard. */
export interface OpenInvoiceSummary {
  id: string;
  startedAt: string;
  lineCount: number;
  quantityCount: number;
  totalPiasters: number;
  customerName: string | null;
  /** True when the invoice holds something a person has to decide about. */
  holdsWork: boolean;
}

export interface NewOpenInvoiceInput {
  branchId: string;
  cashierId: string;
  companyId?: string | null;
  shiftSessionId?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  /** Injectable for tests and for a device clock that is not the system one. */
  now?: string;
  id?: string;
}

export interface AddLineInput {
  productVariantId: string;
  productId: string;
  name: string;
  unitPricePiasters: number;
  quantity?: number;
  discountPiasters?: number;
  key?: string;
}

function isPiasters(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function touch(invoice: OpenInvoice, patch: Partial<OpenInvoice>, now?: string): OpenInvoice {
  return { ...invoice, ...patch, updatedAt: now ?? new Date().toISOString() };
}

/**
 * A new, empty invoice.
 *
 * It refuses to exist without a branch and a cashier: an invoice that belongs to
 * nobody could not be listed for the right person, could not be closed into a
 * sale on the right branch, and would be invisible in the shift-close guard. The
 * caller supplies a real value or none of this is worth doing.
 */
export function createOpenInvoice(input: NewOpenInvoiceInput): OpenInvoice {
  const branchId = input.branchId.trim();
  const cashierId = input.cashierId.trim();
  if (branchId.length === 0) throw new Error('An open invoice needs the branch it was started in');
  if (cashierId.length === 0) throw new Error('An open invoice needs the cashier who started it');
  const now = input.now ?? new Date().toISOString();
  return {
    id: input.id ?? Identifier.generate(),
    companyId: input.companyId ?? null,
    branchId,
    cashierId,
    shiftSessionId: input.shiftSessionId ?? null,
    customerId: input.customerId ?? null,
    customerName: input.customerName ?? null,
    startedAt: now,
    updatedAt: now,
    lines: [],
    payments: [],
  };
}

/**
 * Adds a line, or increments the line already holding that variant.
 *
 * Scanning the same barcode twice is one line of quantity two, which is what the
 * paper shows and what the cashier expects; it also keeps a basket of twenty
 * items from becoming twenty lines on an 80mm receipt.
 */
export function addLine(invoice: OpenInvoice, input: AddLineInput, now?: string): OpenInvoice {
  if (!isPiasters(input.unitPricePiasters)) {
    throw new Error('A line price must be a whole number of piasters');
  }
  const quantity = input.quantity ?? 1;
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error('A line quantity must be a whole number of at least one');
  }
  const discount = input.discountPiasters ?? 0;
  if (!isPiasters(discount)) {
    throw new Error('A line discount must be a whole number of piasters');
  }

  const existing = invoice.lines.find((line) => line.productVariantId === input.productVariantId);
  if (existing) {
    const lines = invoice.lines.map((line) =>
      line.key === existing.key ? { ...line, quantity: line.quantity + quantity } : line,
    );
    return touch(invoice, { lines }, now);
  }

  const line: OpenInvoiceLine = {
    key: input.key ?? Identifier.generate(),
    productVariantId: input.productVariantId,
    productId: input.productId,
    name: input.name,
    unitPricePiasters: input.unitPricePiasters,
    quantity,
    discountPiasters: discount,
  };
  return touch(invoice, { lines: [...invoice.lines, line] }, now);
}

/**
 * Sets a line's quantity. A quantity of zero or less is not a quantity: the
 * caller removes the line instead, so the two actions stay distinct.
 */
export function setLineQuantity(
  invoice: OpenInvoice,
  key: string,
  quantity: number,
  now?: string,
): OpenInvoice {
  const clamped = Number.isFinite(quantity) ? Math.max(1, Math.floor(quantity)) : 1;
  const lines = invoice.lines.map((line) =>
    line.key === key ? { ...line, quantity: clamped } : line,
  );
  return touch(invoice, { lines }, now);
}

export function removeLine(invoice: OpenInvoice, key: string, now?: string): OpenInvoice {
  return touch(invoice, { lines: invoice.lines.filter((line) => line.key !== key) }, now);
}

/**
 * Sets a line's discount, never above the line's own value.
 *
 * A discount larger than the line would make the line negative, and a negative
 * line is not a discount: it is a refund, which has its own path, its own
 * approval and its own document.
 */
export function setLineDiscount(
  invoice: OpenInvoice,
  key: string,
  piasters: number,
  now?: string,
): OpenInvoice {
  const lines = invoice.lines.map((line) => {
    if (line.key !== key) return line;
    const ceiling = line.unitPricePiasters * line.quantity;
    const safe = Number.isFinite(piasters) ? Math.min(Math.max(0, Math.floor(piasters)), ceiling) : 0;
    return { ...line, discountPiasters: safe };
  });
  return touch(invoice, { lines }, now);
}

export function addPayment(
  invoice: OpenInvoice,
  payment: OpenInvoicePayment,
  now?: string,
): OpenInvoice {
  if (!isPiasters(payment.amountPiasters) || payment.amountPiasters === 0) return invoice;
  return touch(invoice, { payments: [...invoice.payments, { ...payment }] }, now);
}

export function setPaymentAmount(
  invoice: OpenInvoice,
  index: number,
  amountPiasters: number,
  now?: string,
): OpenInvoice {
  if (index < 0 || index >= invoice.payments.length) return invoice;
  const safe = Number.isFinite(amountPiasters) ? Math.max(0, Math.floor(amountPiasters)) : 0;
  const payments = invoice.payments.map((payment, i) =>
    i === index ? { ...payment, amountPiasters: safe } : payment,
  );
  return touch(invoice, { payments }, now);
}

export function removePayment(invoice: OpenInvoice, index: number, now?: string): OpenInvoice {
  if (index < 0 || index >= invoice.payments.length) return invoice;
  return touch(invoice, { payments: invoice.payments.filter((_, i) => i !== index) }, now);
}

export function setCustomer(
  invoice: OpenInvoice,
  customer: { id: string; name: string },
  now?: string,
): OpenInvoice {
  return touch(invoice, { customerId: customer.id, customerName: customer.name }, now);
}

export function clearCustomer(invoice: OpenInvoice, now?: string): OpenInvoice {
  return touch(invoice, { customerId: null, customerName: null }, now);
}

/** The money on an open invoice, in the order the printed document shows it. */
export function totalsOf(invoice: OpenInvoice): OpenInvoiceTotals {
  const subtotalPiasters = invoice.lines.reduce(
    (sum, line) => sum + line.unitPricePiasters * line.quantity,
    0,
  );
  const discountPiasters = invoice.lines.reduce((sum, line) => sum + line.discountPiasters, 0);
  const grandTotalPiasters = Math.max(0, subtotalPiasters - discountPiasters);
  const paidPiasters = invoice.payments.reduce((sum, payment) => sum + payment.amountPiasters, 0);
  const duePiasters = Math.max(0, grandTotalPiasters - paidPiasters);
  const changePiasters = Math.max(0, paidPiasters - grandTotalPiasters);
  return {
    subtotalPiasters,
    discountPiasters,
    grandTotalPiasters,
    paidPiasters,
    duePiasters,
    changePiasters,
    lineCount: invoice.lines.length,
    quantityCount: invoice.lines.reduce((sum, line) => sum + line.quantity, 0),
  };
}

/**
 * Whether this invoice holds something a person has to deal with.
 *
 * An invoice the cashier opened and left untouched carries nothing: no line, no
 * payment, no customer. Counting it would put a badge on the till for the whole
 * shift and train the cashier to ignore the badge, so it is excluded from the
 * count and from the shift-close guard, and closed silently with the shift.
 */
export function holdsWork(invoice: OpenInvoice): boolean {
  return invoice.lines.length > 0 || invoice.payments.length > 0 || invoice.customerId !== null;
}

export function summarize(invoice: OpenInvoice): OpenInvoiceSummary {
  const totals = totalsOf(invoice);
  return {
    id: invoice.id,
    startedAt: invoice.startedAt,
    lineCount: totals.lineCount,
    quantityCount: totals.quantityCount,
    totalPiasters: totals.grandTotalPiasters,
    customerName: invoice.customerName,
    holdsWork: holdsWork(invoice),
  };
}

/** The invoices the badge counts and the shift-close guard names, in the order they were started. */
export function invoicesWithWork(invoices: readonly OpenInvoice[]): OpenInvoice[] {
  return invoices.filter(holdsWork);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readLine(value: unknown): OpenInvoiceLine | null {
  if (!isRecord(value)) return null;
  const { key, productVariantId, productId, name, unitPricePiasters, quantity, discountPiasters } =
    value;
  if (typeof key !== 'string' || key.length === 0) return null;
  if (typeof productVariantId !== 'string' || productVariantId.length === 0) return null;
  if (typeof productId !== 'string' || productId.length === 0) return null;
  if (typeof name !== 'string') return null;
  if (typeof unitPricePiasters !== 'number' || !isPiasters(unitPricePiasters)) return null;
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1) return null;
  if (typeof discountPiasters !== 'number' || !isPiasters(discountPiasters)) return null;
  return {
    key,
    productVariantId,
    productId,
    name,
    unitPricePiasters,
    quantity,
    discountPiasters,
  };
}

function readPayment(value: unknown): OpenInvoicePayment | null {
  if (!isRecord(value)) return null;
  const { tenderType, amountPiasters } = value;
  if (typeof tenderType !== 'string' || tenderType.length === 0) return null;
  if (typeof amountPiasters !== 'number' || !isPiasters(amountPiasters)) return null;
  return { tenderType: tenderType as TenderType, amountPiasters };
}

/**
 * Reads an invoice back from the device.
 *
 * Storage is the one input this model cannot trust: it is a string a previous
 * version wrote, a half-finished write left behind, or something a person typed
 * into the developer console. So an unreadable invoice returns null and is
 * dropped rather than half-restored, and a dropped invoice is reported by the
 * caller (the till says how many it could not read) instead of vanishing
 * silently. One bad line drops that line, not the invoice: the cashier can still
 * see what they rang and re-add what is missing.
 */
export function reconstituteOpenInvoice(value: unknown): OpenInvoice | null {
  if (!isRecord(value)) return null;
  const {
    id,
    companyId,
    branchId,
    cashierId,
    shiftSessionId,
    customerId,
    customerName,
    startedAt,
    updatedAt,
    lines,
    payments,
  } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (typeof branchId !== 'string' || branchId.length === 0) return null;
  if (typeof cashierId !== 'string' || cashierId.length === 0) return null;
  if (typeof startedAt !== 'string' || startedAt.length === 0) return null;
  if (!Array.isArray(lines)) return null;

  const readLines: OpenInvoiceLine[] = [];
  for (const line of lines) {
    const parsed = readLine(line);
    if (parsed) readLines.push(parsed);
  }

  const readPayments: OpenInvoicePayment[] = [];
  if (Array.isArray(payments)) {
    for (const payment of payments) {
      const parsed = readPayment(payment);
      if (parsed) readPayments.push(parsed);
    }
  }

  return {
    id,
    companyId: typeof companyId === 'string' ? companyId : null,
    branchId,
    cashierId,
    shiftSessionId: typeof shiftSessionId === 'string' ? shiftSessionId : null,
    customerId: typeof customerId === 'string' ? customerId : null,
    customerName: typeof customerName === 'string' ? customerName : null,
    startedAt,
    updatedAt: typeof updatedAt === 'string' && updatedAt.length > 0 ? updatedAt : startedAt,
    lines: readLines,
    payments: readPayments,
  };
}
