/**
 * Zeroing a shop.
 *
 * The rules under test are the ones that keep an accident from being permanent:
 * a backup is taken before anything is erased, a reset whose backup failed erases
 * nothing, the preview counts what would go, and the period is closed with the
 * backup named in it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';

const backup = vi.hoisted(() => ({
  outcome: { run: { id: 'run-1', ok: true, finishedAt: '2026-12-12T12:00:00.000Z' } } as
    | { run: { id: string; ok: boolean; finishedAt?: string; error?: string } | null },
  calls: [] as string[],
}));

vi.mock('./backup/rolling-backup', () => ({
  getRollingBackupService: () => ({
    run: async (companyId: string, trigger: string) => {
      backup.calls.push(`${companyId}:${trigger}`);
      return backup.outcome;
    },
  }),
}));

import {
  NoScopesChosenError,
  ResetBlockedByBackupError,
  previewReset,
  runReset,
} from './data-reset';

interface Row {
  _id: string;
  company_id: string;
  [key: string]: unknown;
}

function fakeDb(tables: Record<string, Row[]>): Db {
  const db = {
    collection: (name: string) => {
      const rows = (tables[name] ??= []);
      return {
        countDocuments: async (query: Record<string, any> = {}) =>
          rows.filter((row) => matches(row, query)).length,
        find: (query: Record<string, any> = {}) => ({
          toArray: async () => rows.filter((row) => matches(row, query)),
          sort: () => ({ limit: () => ({ toArray: async () => rows.filter((row) => matches(row, query)) }) }),
        }),
        deleteMany: async (query: Record<string, any> = {}) => {
          const keep = rows.filter((row) => !matches(row, query));
          const deletedCount = rows.length - keep.length;
          rows.length = 0;
          rows.push(...keep);
          return { acknowledged: true, deletedCount };
        },
        insertOne: async (row: Row) => {
          rows.push(row);
          return { acknowledged: true };
        },
      };
    },
  };
  return db as unknown as Db;
}

function matches(row: Row, query: Record<string, any>): boolean {
  return Object.entries(query).every(([key, expected]) => {
    const actual = row[key];
    if (expected && typeof expected === 'object' && '$in' in (expected as object)) {
      return ((expected as { $in: unknown[] }).$in ?? []).includes(actual);
    }
    return actual === expected;
  });
}

let tables: Record<string, Row[]>;

beforeEach(() => {
  backup.calls.length = 0;
  backup.outcome = { run: { id: 'run-1', ok: true, finishedAt: '2026-12-12T12:00:00.000Z' } };
  tables = {
    orders: [
      { _id: 'o1', company_id: 'c1' },
      { _id: 'o2', company_id: 'c1' },
      { _id: 'o3', company_id: 'c2' },
    ],
    order_lines: [
      { _id: 'ol1', company_id: 'c1', order_id: 'o1' },
      { _id: 'ol2', company_id: 'c1', order_id: 'o2' },
      { _id: 'ol3', company_id: 'c2', order_id: 'o3' },
    ],
    customers: [
      { _id: 'cu1', company_id: 'c1' },
      { _id: 'cu2', company_id: 'c2' },
    ],
    stock_items: [{ _id: 's1', company_id: 'c1' }],
    rolling_backup_runs: [
      { _id: 'r0', company_id: 'c1', ok: true, started_at: new Date('2026-12-12T10:00:00Z') },
    ],
    period_closures: [],
    audit_entries: [],
  };
});

describe('previewReset', () => {
  it('counts exactly what the chosen scopes hold, and nothing from another shop', async () => {
    const preview = await previewReset(fakeDb(tables), 'c1', ['sales']);
    const sales = preview.scopes[0];
    expect(sales.rows).toBe(4);
    expect(sales.collections).toEqual([
      { collection: 'orders', rows: 2 },
      { collection: 'order_lines', rows: 2 },
    ]);
    expect(preview.rows).toBe(4);
  });

  it('reports the last good backup, which is what a person wants to know first', async () => {
    const preview = await previewReset(fakeDb(tables), 'c1', ['customers']);
    expect(preview.lastBackupAt).toBe('2026-12-12T10:00:00.000Z');
  });
});

describe('runReset', () => {
  it('backs up first, closes the period, then erases only the chosen scope', async () => {
    const db = fakeDb(tables);
    const result = await runReset(db, {
      companyId: 'c1',
      scopes: ['sales'],
      reason: 'starting a new season',
      actor: { id: 'owner-1', source: 'shop' },
    });

    expect(backup.calls).toEqual(['c1:manual']);
    expect(result.rows).toBe(4);
    expect(tables.orders.map((row) => row._id)).toEqual(['o3']);
    expect(tables.order_lines.map((row) => row._id)).toEqual(['ol3']);
    // The customers were not in the chosen scope and are still there.
    expect(tables.customers.map((row) => row._id)).toEqual(['cu1', 'cu2']);

    const closure = tables.period_closures[0];
    expect(closure).toMatchObject({
      company_id: 'c1',
      scopes: ['sales'],
      rows_erased: 4,
      backup_run_id: 'run-1',
      actor_id: 'owner-1',
      actor_source: 'shop',
      reason: 'starting a new season',
    });
  });

  it('erases nothing when the backup did not land', async () => {
    backup.outcome = { run: { id: 'run-2', ok: false, error: 'disk full' } };
    const db = fakeDb(tables);

    await expect(
      runReset(db, {
        companyId: 'c1',
        scopes: ['sales'],
        reason: 'starting over',
        actor: { id: 'owner-1', source: 'shop' },
      }),
    ).rejects.toBeInstanceOf(ResetBlockedByBackupError);

    expect(tables.orders).toHaveLength(3);
    expect(tables.period_closures).toHaveLength(0);
  });

  it('erases nothing when the backup service reports no run at all', async () => {
    backup.outcome = { run: null };
    await expect(
      runReset(fakeDb(tables), {
        companyId: 'c1',
        scopes: ['customers'],
        reason: 'starting over',
        actor: { id: 'owner-1', source: 'shop' },
      }),
    ).rejects.toBeInstanceOf(ResetBlockedByBackupError);
    expect(tables.customers).toHaveLength(2);
  });

  it('refuses a reset with nothing chosen', async () => {
    await expect(
      runReset(fakeDb(tables), {
        companyId: 'c1',
        scopes: [],
        reason: 'nothing',
        actor: { id: 'owner-1', source: 'shop' },
      }),
    ).rejects.toBeInstanceOf(NoScopesChosenError);
    expect(backup.calls).toHaveLength(0);
  });
});
