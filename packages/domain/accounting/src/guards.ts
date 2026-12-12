import { AccountingError } from './errors';

/** Amounts are integer piasters everywhere. A fraction is a bug, never a rounding. */
export function assertPiasters(value: number, field: string): void {
  if (!Number.isInteger(value)) {
    throw new AccountingError(
      'ENTRY_AMOUNT_NOT_INTEGER',
      `${field} must be a whole number of piasters, got ${String(value)}`,
      { field, value },
    );
  }
}
