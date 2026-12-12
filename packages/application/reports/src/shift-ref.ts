/**
 * Which shift does the caller mean?
 *
 * The assistant and the report endpoint both take a shift from a person: "this
 * shift" is the session they have open, "shift 3" is the third shift their branch
 * opened that day, and an id is an id. Resolution lives here, once, so every
 * caller answers that question the same way and the same scoping rule applies.
 */

export type ShiftRef =
  | { kind: 'current' }
  | { kind: 'number'; number: number }
  | { kind: 'id'; id: string };

export type ShiftResolutionCode = 'SHIFT_NOT_FOUND' | 'SHIFT_INVALID_REF';

export class ShiftResolutionError extends Error {
  public constructor(
    public readonly code: ShiftResolutionCode,
    message: string,
  ) {
    super(message);
    this.name = 'ShiftResolutionError';
  }
}

/** The shift columns resolution needs, from `shift_sessions`. */
export interface ShiftRecord {
  id: string;
  companyId: string;
  branchId: string;
  cashierId: string;
  status: string;
  openingCashPiasters: number;
  closingCashPiasters: number | null;
  openedAt: string;
  closedAt: string | null;
}

export interface ShiftLookup {
  findOpenForCashier(
    companyId: string,
    cashierId: string,
    branchId?: string | null,
  ): Promise<ShiftRecord | null>;
  findById(companyId: string, shiftSessionId: string): Promise<ShiftRecord | null>;
  /** Shifts that opened on `date`, in open order. */
  findOpenedOn(companyId: string, branchId: string, date: string): Promise<ShiftRecord[]>;
}

export type ShiftViewScope = 'own' | 'branch';

/**
 * Permissions that mean "this person sees the branch, not only themselves".
 *
 * The permission matrix gives `sales.shift.reconciliation.view` to the cashier
 * and sales employee scoped to their own shift, and to managers, accountants,
 * auditors and the owner without that limit (Permission_Matrix.md §5). The token
 * carries permission codes, not role names, and no permission code separates an
 * assistant manager from a cashier, so the rule reads the codes that only
 * branch-wide roles hold. Anything else resolves to `own`: a caller we cannot
 * place sees their own shift and nothing more.
 */
const BRANCH_SCOPE_PERMISSIONS: readonly string[] = [
  'reports.view.employees',
  'reports.view.financial',
];

export function shiftViewScope(permissions: Iterable<string>): ShiftViewScope {
  const held = new Set(permissions);
  if (held.has('*')) return 'branch';
  return BRANCH_SCOPE_PERMISSIONS.some((code) => held.has(code)) ? 'branch' : 'own';
}

/**
 * Reads what the caller asked for. "this"/"current"/empty is the open shift, a
 * number is a shift of the day, anything else is a shift session id.
 */
export function parseShiftRef(raw: string | null | undefined): ShiftRef {
  const value = (raw ?? '').trim();
  const lowered = value.toLowerCase();
  if (value === '' || lowered === 'current' || lowered === 'this') return { kind: 'current' };

  if (/^\d+$/.test(value)) {
    const number = Number(value);
    if (number < 1) {
      throw new ShiftResolutionError('SHIFT_INVALID_REF', `Shift number ${value} does not exist.`);
    }
    return { kind: 'number', number };
  }

  return { kind: 'id', id: value };
}

export interface ResolveShiftInput {
  companyId: string;
  /** Needed to number shifts of a day; optional for "this shift" and for an id. */
  branchId?: string | null;
  /** The acting user. */
  cashierId: string;
  scope: ShiftViewScope;
  /** Day to number shifts within, YYYY-MM-DD. Defaults to today. */
  date?: string;
}

export interface ResolvedShift extends ShiftRecord {
  /** 1-based position among the shifts the caller can see on that day, when known. */
  shiftNumber: number | null;
}

function notFound(message: string): ShiftResolutionError {
  return new ShiftResolutionError('SHIFT_NOT_FOUND', message);
}

export class ShiftResolver {
  constructor(private readonly lookup: ShiftLookup) {}

  async resolve(input: ResolveShiftInput, ref: ShiftRef): Promise<ResolvedShift> {
    if (ref.kind === 'current') {
      const open = await this.lookup.findOpenForCashier(
        input.companyId,
        input.cashierId,
        input.branchId ?? null,
      );
      if (!open) {
        throw notFound('This cashier has no open shift.');
      }
      return { ...open, shiftNumber: await this.numberOf(input, open) };
    }

    if (ref.kind === 'number') {
      if (!input.branchId) {
        throw new ShiftResolutionError(
          'SHIFT_INVALID_REF',
          'Resolving a shift by number needs the branch it belongs to.',
        );
      }
      const day = input.date ?? new Date().toISOString().slice(0, 10);
      const shifts = await this.visibleShifts(input, input.branchId, day);
      const found = shifts[ref.number - 1];
      if (!found) {
        throw notFound(`No shift ${ref.number} on ${day} that this caller can see.`);
      }
      return { ...found, shiftNumber: ref.number };
    }

    const byId = await this.lookup.findById(input.companyId, ref.id);
    // A caller limited to their own shifts is told the shift does not exist
    // rather than that it belongs to someone else: the answer must not confirm
    // another cashier's session.
    if (!byId || (input.scope === 'own' && byId.cashierId !== input.cashierId)) {
      throw notFound(`No shift ${ref.id} that this caller can see.`);
    }
    return { ...byId, shiftNumber: await this.numberOf(input, byId) };
  }

  private async visibleShifts(
    input: ResolveShiftInput,
    branchId: string,
    date: string,
  ): Promise<ShiftRecord[]> {
    const shifts = await this.lookup.findOpenedOn(input.companyId, branchId, date);
    const ordered = [...shifts].sort((a, b) => a.openedAt.localeCompare(b.openedAt));
    return input.scope === 'own'
      ? ordered.filter((shift) => shift.cashierId === input.cashierId)
      : ordered;
  }

  private async numberOf(
    input: ResolveShiftInput,
    shift: ShiftRecord,
  ): Promise<number | null> {
    const shifts = await this.visibleShifts(input, shift.branchId, shift.openedAt.slice(0, 10));
    const index = shifts.findIndex((candidate) => candidate.id === shift.id);
    return index < 0 ? null : index + 1;
  }
}
