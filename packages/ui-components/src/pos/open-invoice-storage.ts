import { reconstituteOpenInvoice, type OpenInvoice } from '@packages/domain-sales';

/**
 * Where the till keeps the invoices it has not closed (Business_Rules.md
 * BR-SAL-013).
 *
 * The device is the right place and the only place: an open invoice is not a
 * sale, so it has no business on the server, and it has to be there when the
 * connection is not. It is written on every change, so a reload, a crash or a
 * power cut costs at most the keystroke in flight.
 *
 * The key names the branch and the cashier, because an invoice belongs to both:
 * a cashier who signs in on the same till must not find the previous person's
 * basket and complete it by accident, and two branches never share a drawer.
 */
export const OPEN_INVOICE_STORAGE_VERSION = 1;
export const OPEN_INVOICE_STORAGE_PREFIX = 'smart_retail_os_open_invoices';

export interface OpenInvoiceSnapshot {
  version: number;
  /** The invoice the till was showing, so a reload returns to it. */
  currentId: string;
  invoices: OpenInvoice[];
}

/** The part of `Storage` this needs; injectable so tests do not need a browser. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function openInvoiceStorageKey(branchId: string, cashierId: string): string {
  const branch = branchId.trim() || 'unknown-branch';
  const cashier = cashierId.trim() || 'unidentified-cashier';
  return `${OPEN_INVOICE_STORAGE_PREFIX}:${branch}:${cashier}`;
}

/** The device's own storage, or null where there is none (server render, tests). */
export function deviceStorage(): KeyValueStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    // A browser with storage disabled throws on access. The till keeps selling;
    // it just cannot survive a reload, which is better than not opening at all.
    return null;
  }
}

export interface LoadedOpenInvoices {
  snapshot: OpenInvoiceSnapshot | null;
  /**
   * How many invoices could not be read back. Reported to the cashier rather
   * than swallowed: a basket that disappeared is something they have to know
   * about before they start the next one.
   */
  unreadable: number;
}

/**
 * Reads what the last run left behind.
 *
 * Anything unreadable is dropped, never half-restored: a restored invoice with
 * a line missing is worse than no invoice, because it would print a total that
 * is not the basket the customer handed over.
 */
export function readOpenInvoices(
  storage: KeyValueStorage | null,
  key: string,
): LoadedOpenInvoices {
  if (!storage) return { snapshot: null, unreadable: 0 };
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return { snapshot: null, unreadable: 0 };
  }
  if (!raw) return { snapshot: null, unreadable: 0 };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { snapshot: null, unreadable: 1 };
  }
  if (typeof parsed !== 'object' || parsed === null) return { snapshot: null, unreadable: 1 };

  const record = parsed as Record<string, unknown>;
  if (record.version !== OPEN_INVOICE_STORAGE_VERSION) {
    // A payload from a shape this build does not know. Keeping it would mean
    // reading fields that may mean something else now.
    return { snapshot: null, unreadable: 1 };
  }
  const invoicesRaw = Array.isArray(record.invoices) ? record.invoices : [];
  const invoices: OpenInvoice[] = [];
  let unreadable = 0;
  for (const candidate of invoicesRaw) {
    const invoice = reconstituteOpenInvoice(candidate);
    if (invoice) invoices.push(invoice);
    else unreadable += 1;
  }
  if (invoices.length === 0) return { snapshot: null, unreadable };

  const currentId =
    typeof record.currentId === 'string' && invoices.some((i) => i.id === record.currentId)
      ? record.currentId
      : invoices[0].id;

  return { snapshot: { version: OPEN_INVOICE_STORAGE_VERSION, currentId, invoices }, unreadable };
}

/** Writes the whole set, so what is on the device is what the till is showing. */
export function writeOpenInvoices(
  storage: KeyValueStorage | null,
  key: string,
  snapshot: OpenInvoiceSnapshot,
): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify({ ...snapshot, version: OPEN_INVOICE_STORAGE_VERSION }));
  } catch {
    // A full disk must not stop a sale. The invoices stay in memory and the till
    // says it could not save them; nothing else here depends on the write.
  }
}

export function clearStoredOpenInvoices(storage: KeyValueStorage | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to recover: the next write replaces the value anyway.
  }
}
