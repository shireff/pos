import { Identifier } from '@packages/shared-kernel';

/**
 * A table a restaurant seats guests at.
 *
 * A table is furniture, not a sale: it holds a name the floor staff call it, the
 * number of people it seats, and whether it is in use tonight. What makes it
 * worth a record at all is the rule underneath — a table holds at most one open
 * ticket — because that rule is what stops two waiters opening two bills for the
 * same four people and charging them twice.
 */
export interface DiningTable {
  readonly id: string;
  readonly companyId: string;
  readonly branchId: string;
  /** What the staff call it: "٧", "Terrace 2", "الكابينة". */
  readonly name: string;
  readonly seats: number;
  /** The part of the floor it stands in, when the shop names its areas. */
  readonly zone: string | null;
  /** A table taken out of service is kept, with its history, and cannot be opened. */
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface NewDiningTableInput {
  companyId: string;
  branchId: string;
  name: string;
  seats?: number;
  zone?: string | null;
  /** Injectable for tests and for a device clock that is not the system one. */
  now?: string;
  id?: string;
}

/** A refusal a caller can act on: the code says which field, the message says why. */
export class TableRefusedError extends Error {
  public constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'TableRefusedError';
  }
}

const MAX_NAME = 40;
const MAX_SEATS = 40;

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new TableRefusedError('TABLE_NAME_REQUIRED', 'A table needs the name the floor calls it');
  }
  if (trimmed.length > MAX_NAME) {
    throw new TableRefusedError(
      'TABLE_NAME_TOO_LONG',
      `A table name is at most ${MAX_NAME} characters, so it still fits the floor plan`,
    );
  }
  return trimmed;
}

function cleanSeats(seats: number): number {
  if (!Number.isSafeInteger(seats) || seats < 1 || seats > MAX_SEATS) {
    throw new TableRefusedError(
      'TABLE_SEATS_INVALID',
      `A table seats between 1 and ${MAX_SEATS} people`,
    );
  }
  return seats;
}

function cleanZone(zone: string | null | undefined): string | null {
  if (zone === null || zone === undefined) return null;
  const trimmed = zone.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function createDiningTable(input: NewDiningTableInput): DiningTable {
  const companyId = input.companyId.trim();
  const branchId = input.branchId.trim();
  if (companyId.length === 0) throw new TableRefusedError('TABLE_COMPANY_REQUIRED', 'A table belongs to a company');
  if (branchId.length === 0) throw new TableRefusedError('TABLE_BRANCH_REQUIRED', 'A table belongs to a branch');
  const now = input.now ?? new Date().toISOString();
  return {
    id: input.id ?? Identifier.generate(),
    companyId,
    branchId,
    name: cleanName(input.name),
    seats: cleanSeats(input.seats ?? 4),
    zone: cleanZone(input.zone),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

export interface DiningTablePatch {
  name?: string;
  seats?: number;
  zone?: string | null;
  isActive?: boolean;
  now?: string;
}

/**
 * Renames a table, changes how many it seats, moves it to another zone, or takes
 * it out of service. Every field is optional; a patch that changes nothing is
 * still a new table value, so the caller can save without asking which changed.
 */
export function updateDiningTable(table: DiningTable, patch: DiningTablePatch): DiningTable {
  return {
    ...table,
    name: patch.name === undefined ? table.name : cleanName(patch.name),
    seats: patch.seats === undefined ? table.seats : cleanSeats(patch.seats),
    zone: patch.zone === undefined ? table.zone : cleanZone(patch.zone),
    isActive: patch.isActive === undefined ? table.isActive : patch.isActive,
    updatedAt: patch.now ?? new Date().toISOString(),
  };
}

/** What the floor shows for one table: the table, and the ticket sitting on it. */
export interface FloorSlot<TTicket> {
  readonly table: DiningTable;
  readonly ticket: TTicket | null;
}

/**
 * The floor, table by table, each with the ticket on it or nothing.
 *
 * Tables are listed in the order they were created, which is the order the shop
 * set them up in and therefore the order staff read the floor in. A ticket that
 * names a table which no longer exists is dropped rather than shown against a
 * ghost: the table was deleted, and a bill with no table on the floor plan is a
 * question for the person holding the tablet, not something to guess at here.
 */
export function floorOf<TTicket>(
  tables: readonly DiningTable[],
  tickets: readonly TTicket[],
  ticketTableId: (ticket: TTicket) => string | null,
): FloorSlot<TTicket>[] {
  const byTable = new Map<string, TTicket>();
  for (const ticket of tickets) {
    const tableId = ticketTableId(ticket);
    if (tableId) byTable.set(tableId, ticket);
  }
  return tables.map((table) => ({ table, ticket: byTable.get(table.id) ?? null }));
}

/** The ticket already open on this table, if any. One table, one bill. */
export function ticketOnTable<TTicket>(
  tickets: readonly TTicket[],
  tableId: string,
  ticketTableId: (ticket: TTicket) => string | null,
): TTicket | null {
  for (const ticket of tickets) {
    if (ticketTableId(ticket) === tableId) return ticket;
  }
  return null;
}
