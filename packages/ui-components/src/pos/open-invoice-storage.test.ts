import { describe, it, expect } from 'vitest';
import { createOpenInvoice, addLine } from '@packages/domain-sales';
import {
  clearStoredOpenInvoices,
  openInvoiceStorageKey,
  readOpenInvoices,
  writeOpenInvoices,
  type KeyValueStorage,
  type OpenInvoiceSnapshot,
} from './open-invoice-storage';

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & { dump(): Record<string, string> } {
  const data = { ...initial };
  return {
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
    dump: () => data,
  };
}

function invoiceAt(branch: string, cashier: string, id = 'invoice-1') {
  return createOpenInvoice({ branchId: branch, cashierId: cashier, now: '2026-12-12T10:00:00.000Z', id });
}

describe('where the till keeps its open invoices', () => {
  it('names the branch and the cashier, so two people never share a basket', () => {
    expect(openInvoiceStorageKey('branch-1', 'cashier-1')).not.toBe(
      openInvoiceStorageKey('branch-1', 'cashier-2'),
    );
    expect(openInvoiceStorageKey('branch-1', 'cashier-1')).not.toBe(
      openInvoiceStorageKey('branch-2', 'cashier-1'),
    );
    // A session that has not loaded a person yet still gets a stable key rather
    // than overwriting somebody else's.
    expect(openInvoiceStorageKey('', '')).toContain('unknown-branch');
  });

  it('gives back exactly what it was given', () => {
    const storage = memoryStorage();
    const key = openInvoiceStorageKey('branch-1', 'cashier-1');
    const open = addLine(invoiceAt('branch-1', 'cashier-1'), {
      productVariantId: 'v1',
      productId: 'p1',
      name: 'Tea',
      unitPricePiasters: 15000,
    });
    const snapshot: OpenInvoiceSnapshot = { version: 1, currentId: open.id, invoices: [open] };
    writeOpenInvoices(storage, key, snapshot);

    const loaded = readOpenInvoices(storage, key);
    expect(loaded.unreadable).toBe(0);
    expect(loaded.snapshot?.invoices[0].lines[0].name).toBe('Tea');
    expect(loaded.snapshot?.currentId).toBe(open.id);
  });

  it('reads nothing when there is nothing, without calling it damage', () => {
    const loaded = readOpenInvoices(memoryStorage(), openInvoiceStorageKey('b', 'c'));
    expect(loaded.snapshot).toBeNull();
    expect(loaded.unreadable).toBe(0);
  });

  it('refuses a payload it does not recognise instead of guessing at it', () => {
    const key = openInvoiceStorageKey('b', 'c');
    const wrongVersion = memoryStorage({
      [key]: JSON.stringify({ version: 99, currentId: 'x', invoices: [invoiceAt('b', 'c')] }),
    });
    expect(readOpenInvoices(wrongVersion, key).snapshot).toBeNull();

    const notJson = memoryStorage({ [key]: '{ this is not json' });
    expect(readOpenInvoices(notJson, key)).toEqual({ snapshot: null, unreadable: 1 });
  });

  it('keeps the invoices it can read and counts the ones it cannot', () => {
    const key = openInvoiceStorageKey('b', 'c');
    const good = invoiceAt('b', 'c', 'good');
    const storage = memoryStorage({
      [key]: JSON.stringify({
        version: 1,
        currentId: 'good',
        invoices: [good, { id: 'broken', lines: 'nope' }],
      }),
    });
    const loaded = readOpenInvoices(storage, key);
    expect(loaded.snapshot?.invoices).toHaveLength(1);
    expect(loaded.unreadable).toBe(1);
  });

  it('shows the first invoice when the one that was on screen is gone', () => {
    const key = openInvoiceStorageKey('b', 'c');
    const one = invoiceAt('b', 'c', 'one');
    const two = invoiceAt('b', 'c', 'two');
    const storage = memoryStorage({
      [key]: JSON.stringify({ version: 1, currentId: 'deleted', invoices: [one, two] }),
    });
    expect(readOpenInvoices(storage, key).snapshot?.currentId).toBe('one');
  });

  it('survives a full disk: a failed write never breaks the sale', () => {
    const storage: KeyValueStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    expect(() =>
      writeOpenInvoices(storage, openInvoiceStorageKey('b', 'c'), {
        version: 1,
        currentId: 'i',
        invoices: [invoiceAt('b', 'c', 'i')],
      }),
    ).not.toThrow();
  });

  it('forgets the set when the till is wiped', () => {
    const storage = memoryStorage();
    const key = openInvoiceStorageKey('b', 'c');
    writeOpenInvoices(storage, key, {
      version: 1,
      currentId: 'i',
      invoices: [invoiceAt('b', 'c', 'i')],
    });
    clearStoredOpenInvoices(storage, key);
    expect(readOpenInvoices(storage, key).snapshot).toBeNull();
  });
});
