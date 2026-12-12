import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addLine as addLineTo,
  addPayment as addPaymentTo,
  clearCustomer as clearCustomerFrom,
  createOpenInvoice,
  holdsWork,
  invoicesWithWork,
  removeLine as removeLineFrom,
  removePayment as removePaymentFrom,
  setCustomer as setCustomerOn,
  setLineDiscount as setLineDiscountOn,
  setLineQuantity as setLineQuantityOn,
  setPaymentAmount as setPaymentAmountOn,
  totalsOf,
  type AddLineInput,
  type OpenInvoice,
  type OpenInvoicePayment,
  type OpenInvoiceTotals,
} from '@packages/domain-sales';
import {
  deviceStorage,
  openInvoiceStorageKey,
  readOpenInvoices,
  writeOpenInvoices,
  type KeyValueStorage,
} from './open-invoice-storage';

/**
 * The invoices the till is holding open, and the actions that change them.
 *
 * The till always has exactly one invoice on screen, even when it is empty:
 * a cashier who has just closed one should not be asked to create the next one,
 * and a screen with no invoice is a screen with nowhere to scan into. Closing an
 * invoice therefore removes it and puts a fresh empty one in front of the
 * cashier, in one action.
 *
 * Everything is written to the device as it changes, so the list survives a
 * reload, a crash and a flat battery, and it is scoped to this branch and this
 * cashier.
 */
export interface OpenInvoicesOptions {
  branchId: string;
  cashierId: string;
  companyId?: string | null;
  shiftSessionId?: string | null;
  /** Injectable for tests; the device's own storage by default. */
  storage?: KeyValueStorage | null;
}

export interface OpenInvoicesController {
  invoices: OpenInvoice[];
  current: OpenInvoice;
  currentId: string;
  /** The current invoice's money, in the order the printed document reads it. */
  totals: OpenInvoiceTotals;
  /** The invoices that hold work: what the badge counts and the shift close names. */
  workHolding: OpenInvoice[];
  openCount: number;
  /** Invoices the last run could not read back, so the till can say so. */
  unreadable: number;
  selectInvoice: (id: string) => void;
  /** A fresh invoice, unless the one on screen is already empty. */
  startInvoice: () => void;
  addLine: (input: AddLineInput) => void;
  setLineQuantity: (key: string, quantity: number) => void;
  setLineDiscount: (key: string, piasters: number) => void;
  removeLine: (key: string) => void;
  addPayment: (payment: OpenInvoicePayment) => void;
  setPaymentAmount: (index: number, piasters: number) => void;
  removePayment: (index: number) => void;
  setCustomer: (customer: { id: string; name: string }) => void;
  clearCustomer: () => void;
  /** Removes an invoice whose sale is now recorded, and opens a fresh one. */
  closeInvoice: (id: string) => void;
  /** Throws away an invoice and what it holds. The caller confirms first. */
  discardInvoice: (id: string) => void;
  /** Drops the empty invoices left over when a shift closes. */
  settleClosedShift: () => void;
}

interface TillState {
  invoices: OpenInvoice[];
  currentId: string;
  unreadable: number;
}

function freshInvoice(options: OpenInvoicesOptions): OpenInvoice {
  return createOpenInvoice({
    branchId: options.branchId,
    cashierId: options.cashierId,
    companyId: options.companyId ?? null,
    shiftSessionId: options.shiftSessionId ?? null,
  });
}

export function useOpenInvoices(options: OpenInvoicesOptions): OpenInvoicesController {
  const { branchId, cashierId, companyId, shiftSessionId } = options;
  const storage = options.storage === undefined ? deviceStorage() : options.storage;
  const storageKey = openInvoiceStorageKey(branchId, cashierId);
  const newInvoice = useCallback(
    () => freshInvoice({ branchId, cashierId, companyId, shiftSessionId }),
    [branchId, cashierId, companyId, shiftSessionId],
  );

  const load = useCallback((): TillState => {
    const { snapshot, unreadable } = readOpenInvoices(storage, storageKey);
    if (!snapshot) {
      const invoice = newInvoice();
      return { invoices: [invoice], currentId: invoice.id, unreadable };
    }
    return { invoices: snapshot.invoices, currentId: snapshot.currentId, unreadable };
  }, [storage, storageKey, newInvoice]);

  const [state, setState] = useState<TillState>(load);

  // The key names the branch and the cashier, so a different person signing in on
  // this till gets their own set rather than the last one's.
  const keyRef = useRef(storageKey);
  if (keyRef.current !== storageKey) {
    keyRef.current = storageKey;
    setState(load());
  }

  useEffect(() => {
    writeOpenInvoices(storage, storageKey, {
      version: 1,
      currentId: state.currentId,
      invoices: state.invoices,
    });
  }, [storage, storageKey, state]);

  const current = useMemo(
    () => state.invoices.find((invoice) => invoice.id === state.currentId) ?? state.invoices[0],
    [state],
  );

  const updateCurrent = useCallback((change: (invoice: OpenInvoice) => OpenInvoice) => {
    setState((previous) => ({
      ...previous,
      invoices: previous.invoices.map((invoice) =>
        invoice.id === previous.currentId ? change(invoice) : invoice,
      ),
    }));
  }, []);

  const selectInvoice = useCallback((id: string) => {
    setState((previous) =>
      previous.invoices.some((invoice) => invoice.id === id)
        ? { ...previous, currentId: id }
        : previous,
    );
  }, []);

  const startInvoice = useCallback(() => {
    setState((previous) => {
      const shown = previous.invoices.find((invoice) => invoice.id === previous.currentId);
      // A blank invoice is already the fresh one: opening a second empty one
      // would leave the cashier choosing between two identical screens.
      if (shown && !holdsWork(shown)) return previous;
      const invoice = newInvoice();
      return { ...previous, invoices: [...previous.invoices, invoice], currentId: invoice.id };
    });
  }, [newInvoice]);

  const closeInvoice = useCallback(
    (id: string) => {
      setState((previous) => {
        const remaining = previous.invoices.filter((invoice) => invoice.id !== id);
        if (previous.currentId !== id) {
          // Closed from the list while another invoice is on screen: the cashier
          // keeps working where they were.
          return { ...previous, invoices: remaining };
        }
        // The invoice that was closed was the one on screen. A fresh one takes
        // its place, so the next customer can be rung up without a second click.
        const invoice = newInvoice();
        return { ...previous, invoices: [...remaining, invoice], currentId: invoice.id };
      });
    },
    [newInvoice],
  );

  const discardInvoice = useCallback(
    (id: string) => {
      setState((previous) => {
        const remaining = previous.invoices.filter((invoice) => invoice.id !== id);
        if (remaining.length === 0) {
          const invoice = newInvoice();
          return { ...previous, invoices: [invoice], currentId: invoice.id };
        }
        if (previous.currentId !== id) return { ...previous, invoices: remaining };
        // The invoice on screen is gone, so show the next one still holding work;
        // an empty invoice is the last resort, not the first.
        const next = invoicesWithWork(remaining)[0] ?? remaining[0];
        return { ...previous, invoices: remaining, currentId: next.id };
      });
    },
    [newInvoice],
  );

  const settleClosedShift = useCallback(() => {
    setState((previous) => {
      const invoice = newInvoice();
      return { ...previous, invoices: [invoice], currentId: invoice.id };
    });
  }, [newInvoice]);

  const workHolding = useMemo(() => invoicesWithWork(state.invoices), [state.invoices]);

  return {
    invoices: state.invoices,
    current,
    currentId: current.id,
    totals: totalsOf(current),
    workHolding,
    openCount: workHolding.length,
    unreadable: state.unreadable,
    selectInvoice,
    startInvoice,
    addLine: (input) => updateCurrent((invoice) => addLineTo(invoice, input)),
    setLineQuantity: (key, quantity) =>
      updateCurrent((invoice) => setLineQuantityOn(invoice, key, quantity)),
    setLineDiscount: (key, piasters) =>
      updateCurrent((invoice) => setLineDiscountOn(invoice, key, piasters)),
    removeLine: (key) => updateCurrent((invoice) => removeLineFrom(invoice, key)),
    addPayment: (payment) => updateCurrent((invoice) => addPaymentTo(invoice, payment)),
    setPaymentAmount: (index, piasters) =>
      updateCurrent((invoice) => setPaymentAmountOn(invoice, index, piasters)),
    removePayment: (index) => updateCurrent((invoice) => removePaymentFrom(invoice, index)),
    setCustomer: (customer) => updateCurrent((invoice) => setCustomerOn(invoice, customer)),
    clearCustomer: () => updateCurrent((invoice) => clearCustomerFrom(invoice)),
    closeInvoice,
    discardInvoice,
    settleClosedShift,
  };
}
