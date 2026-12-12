import { describe, it, expect } from 'vitest';
import {
  ShiftResolutionError,
  ShiftResolver,
  parseShiftRef,
  shiftViewScope,
  type ShiftLookup,
  type ShiftRecord,
} from './shift-ref';

const COMPANY = 'company-1';
const BRANCH = 'branch-1';

function shift(
  id: string,
  cashierId: string,
  openedAt: string,
  overrides: Partial<ShiftRecord> = {},
): ShiftRecord {
  return {
    id,
    companyId: COMPANY,
    branchId: BRANCH,
    cashierId,
    status: 'closed',
    openingCashPiasters: 50_000,
    closingCashPiasters: 51_000,
    openedAt,
    closedAt: openedAt.replace('08:00', '15:00'),
    ...overrides,
  };
}

const SHIFTS: ShiftRecord[] = [
  shift('shift-1', 'cashier-1', '2026-12-12T08:00:00.000Z'),
  shift('shift-2', 'cashier-2', '2026-12-12T12:00:00.000Z'),
  shift('shift-3', 'cashier-1', '2026-12-12T16:00:00.000Z'),
];

const OPEN: ShiftRecord = shift('shift-open', 'cashier-1', '2026-12-12T20:00:00.000Z', {
  status: 'open',
  closingCashPiasters: null,
  closedAt: null,
});

function lookup(): ShiftLookup {
  return {
    async findOpenForCashier(companyId, cashierId, branchId) {
      if (companyId !== COMPANY) return null;
      const open = [OPEN, ...SHIFTS].find(
        (row) =>
          row.status === 'open' && row.cashierId === cashierId && (!branchId || row.branchId === branchId),
      );
      return open ?? null;
    },
    async findById(companyId, id) {
      if (companyId !== COMPANY) return null;
      return [OPEN, ...SHIFTS].find((row) => row.id === id) ?? null;
    },
    async findOpenedOn(companyId, branchId, date) {
      if (companyId !== COMPANY || branchId !== BRANCH) return [];
      return [OPEN, ...SHIFTS].filter((row) => row.openedAt.slice(0, 10) === date);
    },
  };
}

const resolver = new ShiftResolver(lookup());

const cashier = {
  companyId: COMPANY,
  branchId: BRANCH,
  cashierId: 'cashier-1',
  scope: 'own' as const,
  date: '2026-12-12',
};

const manager = { ...cashier, cashierId: 'manager-1', scope: 'branch' as const };

describe('parseShiftRef', () => {
  it('reads "this shift" as the caller’s open session', () => {
    expect(parseShiftRef('')).toEqual({ kind: 'current' });
    expect(parseShiftRef('current')).toEqual({ kind: 'current' });
    expect(parseShiftRef('This')).toEqual({ kind: 'current' });
    expect(parseShiftRef(null)).toEqual({ kind: 'current' });
  });

  it('reads a number as a shift of the day and anything else as an id', () => {
    expect(parseShiftRef('3')).toEqual({ kind: 'number', number: 3 });
    expect(parseShiftRef('shift-2')).toEqual({ kind: 'id', id: 'shift-2' });
  });

  it('rejects a shift number below one', () => {
    expect(() => parseShiftRef('0')).toThrow(ShiftResolutionError);
  });
});

describe('shiftViewScope', () => {
  it('scopes a caller holding only the shift reconciliation permission to their own shift', () => {
    expect(shiftViewScope(['sales.shift.reconciliation.view', 'sales.view', 'reports.view.sales'])).toBe(
      'own',
    );
  });

  it('lets a manager read the branch', () => {
    expect(shiftViewScope(['sales.shift.reconciliation.view', 'reports.view.employees'])).toBe('branch');
    expect(shiftViewScope(['reports.view.financial'])).toBe('branch');
    expect(shiftViewScope(['*'])).toBe('branch');
  });
});

describe('ShiftResolver', () => {
  it('resolves "this shift" to the caller’s open session', async () => {
    const resolved = await resolver.resolve(cashier, { kind: 'current' });
    expect(resolved.id).toBe('shift-open');
    expect(resolved.status).toBe('open');
    // Third shift the cashier opened that day, counting only their own.
    expect(resolved.shiftNumber).toBe(3);
  });

  it('says so when the caller has no open shift', async () => {
    await expect(
      resolver.resolve({ ...cashier, cashierId: 'cashier-2' }, { kind: 'current' }),
    ).rejects.toMatchObject({ code: 'SHIFT_NOT_FOUND' });
  });

  it('numbers a manager’s shifts across the branch and a cashier’s among their own', async () => {
    const forManager = await resolver.resolve(manager, { kind: 'number', number: 2 });
    expect(forManager.id).toBe('shift-2');

    const forCashier = await resolver.resolve(cashier, { kind: 'number', number: 2 });
    expect(forCashier.id).toBe('shift-3');
    expect(forCashier.shiftNumber).toBe(2);
  });

  it('does not let a cashier reach another cashier’s shift by number', async () => {
    await expect(resolver.resolve(cashier, { kind: 'number', number: 2 })).resolves.toMatchObject({
      cashierId: 'cashier-1',
    });
    // cashier-1 opened three shifts that day, so a fourth does not exist for them.
    await expect(resolver.resolve(cashier, { kind: 'number', number: 4 })).rejects.toMatchObject({
      code: 'SHIFT_NOT_FOUND',
    });
  });

  it('does not confirm that another cashier’s shift exists', async () => {
    const other = await resolver.resolve(manager, { kind: 'id', id: 'shift-2' });
    expect(other.cashierId).toBe('cashier-2');

    await expect(resolver.resolve(cashier, { kind: 'id', id: 'shift-2' })).rejects.toMatchObject({
      code: 'SHIFT_NOT_FOUND',
    });
  });

  it('resolves an id within the caller’s own shifts and numbers it', async () => {
    const resolved = await resolver.resolve(cashier, { kind: 'id', id: 'shift-3' });
    expect(resolved.id).toBe('shift-3');
    expect(resolved.shiftNumber).toBe(2);
  });

  it('needs a branch to resolve a shift by number', async () => {
    await expect(
      resolver.resolve({ ...cashier, branchId: null }, { kind: 'number', number: 1 }),
    ).rejects.toMatchObject({ code: 'SHIFT_INVALID_REF' });
  });

  it('keeps one company’s shifts out of another company’s answers', async () => {
    await expect(
      resolver.resolve({ ...cashier, companyId: 'company-2' }, { kind: 'id', id: 'shift-1' }),
    ).rejects.toMatchObject({ code: 'SHIFT_NOT_FOUND' });
  });
});
