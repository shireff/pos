import type { Db } from 'mongodb';
import { getRollingBackupService } from './backup/rolling-backup';

/**
 * Zeroing a shop: what the owner may erase, and the one safe way to do it.
 *
 * The owner asked to start a shop over — a new season, a new set of books, a
 * shop that was used for training. That is destructive enough that the shape of
 * the operation matters more than the feature:
 *
 *  - **A backup first, always.** The copy is taken with the rolling-backup
 *    service the till already uses (one file per client, staged and reversible),
 *    and a reset whose backup did not land is refused rather than run. There is
 *    no flag to skip it, because the case it protects against is the one where
 *    nobody is looking.
 *  - **Scopes, not "everything".** A shop may clear its sales and keep its
 *    inventory, or clear customers and keep the books. Each scope names the
 *    collections it owns, so what is erased is a list a person can read before
 *    they agree to it.
 *  - **The period is closed, not just emptied.** The reset writes a closure
 *    record naming the moment, the scopes and the backup that holds the data, so
 *    an invoice that appeared in a tax return can still be produced afterwards.
 *
 * Nothing here decides who may run it: the route checks the permission, and the
 * master panel checks that the caller is a platform admin.
 */
export const RESET_SCOPES = ['sales', 'inventory', 'customers', 'accounts'] as const;

export type ResetScope = (typeof RESET_SCOPES)[number];

export function isResetScope(value: unknown): value is ResetScope {
  return typeof value === 'string' && (RESET_SCOPES as readonly string[]).includes(value);
}

/**
 * What each scope owns.
 *
 * `collections` are rows carrying the company themselves. `children` are the
 * lines under them — they carry no company of their own, so they are removed by
 * the ids of the parents in the same scope, never by a guess.
 */
interface ScopePlan {
  readonly label: string;
  readonly collections: readonly string[];
  readonly children: readonly { readonly collection: string; readonly parentField: string; readonly parent: string }[];
}

const SCOPE_PLANS: Record<ResetScope, ScopePlan> = {
  sales: {
    label: 'Sales and invoices',
    collections: ['orders', 'payments', 'returns', 'shift_sessions', 'sale_overrides'],
    children: [
      { collection: 'order_lines', parentField: 'order_id', parent: 'orders' },
      { collection: 'return_lines', parentField: 'return_id', parent: 'returns' },
    ],
  },
  inventory: {
    label: 'Inventory',
    collections: ['stock_items', 'stock_movement_events', 'stock_transfers', 'batches'],
    children: [{ collection: 'stock_transfer_lines', parentField: 'transfer_id', parent: 'stock_transfers' }],
  },
  customers: {
    label: 'Customers',
    collections: ['customers', 'credit_ledger_entries', 'loyalty_events'],
    children: [],
  },
  accounts: {
    label: 'Accounts and vouchers',
    collections: ['journal_entries', 'vouchers', 'accounts', 'expense_categories', 'accounting_counters'],
    children: [],
  },
};

export interface ResetCount {
  readonly collection: string;
  readonly rows: number;
}

export interface ResetScopePreview {
  readonly scope: ResetScope;
  readonly label: string;
  readonly collections: ResetCount[];
  readonly rows: number;
}

export interface ResetPreview {
  readonly companyId: string;
  readonly scopes: ResetScopePreview[];
  readonly rows: number;
  /** The newest backup this shop has, and whether it can be relied on. */
  readonly lastBackupAt: string | null;
}

/** Thrown when the backup a reset depends on did not land. */
export class ResetBlockedByBackupError extends Error {
  public constructor(public readonly detail: string) {
    super(
      'The backup that has to come before a reset could not be written, so nothing was erased',
    );
    this.name = 'ResetBlockedByBackupError';
  }
}

export class NoScopesChosenError extends Error {
  public constructor() {
    super('Choose at least one thing to erase');
    this.name = 'NoScopesChosenError';
  }
}

async function countIn(db: Db, collection: string, companyId: string): Promise<number> {
  return db.collection(collection).countDocuments({ company_id: companyId });
}

async function parentIds(db: Db, collection: string, companyId: string): Promise<unknown[]> {
  const rows = await db
    .collection(collection)
    .find({ company_id: companyId }, { projection: { _id: 1 } })
    .toArray();
  return rows.map((row) => row._id);
}

async function countChildren(
  db: Db,
  child: { collection: string; parentField: string; parent: string },
  companyId: string,
): Promise<number> {
  const ids = await parentIds(db, child.parent, companyId);
  if (ids.length === 0) return 0;
  return db
    .collection(child.collection)
    .countDocuments({ [child.parentField]: { $in: ids } } as never);
}

/**
 * Exactly what a reset of these scopes would erase, counted now.
 *
 * The screen shows this list before anybody confirms, so the person reading it
 * sees rows rather than a promise: "1,204 invoices, 3,880 lines, 61 customers".
 */
export async function previewReset(
  db: Db,
  companyId: string,
  scopes: readonly ResetScope[],
): Promise<ResetPreview> {
  const wanted = scopes.length > 0 ? scopes : RESET_SCOPES;
  const previews: ResetScopePreview[] = [];

  for (const scope of wanted) {
    const plan = SCOPE_PLANS[scope];
    const counts: ResetCount[] = [];
    for (const collection of plan.collections) {
      counts.push({ collection, rows: await countIn(db, collection, companyId) });
    }
    for (const child of plan.children) {
      counts.push({ collection: child.collection, rows: await countChildren(db, child, companyId) });
    }
    previews.push({
      scope,
      label: plan.label,
      collections: counts.filter((count) => count.rows > 0),
      rows: counts.reduce((total, count) => total + count.rows, 0),
    });
  }

  const runs = await db
    .collection('rolling_backup_runs')
    .find({ company_id: companyId })
    .sort({ started_at: -1 })
    .limit(1)
    .toArray();

  const last = runs[0] as { started_at?: Date; ok?: boolean } | undefined;

  return {
    companyId,
    scopes: previews,
    rows: previews.reduce((total, scope) => total + scope.rows, 0),
    lastBackupAt:
      last?.ok && last.started_at instanceof Date ? last.started_at.toISOString() : null,
  };
}

/**
 * Sets the shop back up with the chart a new shop starts from.
 *
 * A reset of the accounts erases the chart with the rest of the books, and a
 * shop without a chart cannot post a sale. So the same use case that provisions
 * a new client is run again afterwards, from the same code path, rather than the
 * reset writing a chart of its own. Injected so a test does not need the
 * accounting stack to prove the reset erases.
 */
export type ReseedChart = (companyId: string, actorId: string) => Promise<boolean>;

export async function reseedChartFromProvisioning(
  db: Db,
  companyId: string,
  actorId: string,
): Promise<boolean> {
  const branch = (await db
    .collection('branches')
    .findOne({ company_id: companyId, is_deleted: { $ne: true } })) as
    | { _id?: unknown; name?: unknown }
    | null;
  const branchId = branch?._id;
  if (typeof branchId !== 'string') return false;

  const { getAccountingDeps } = await import('./accounting-deps');
  await getAccountingDeps().seedChart.execute({
    companyId,
    branchId,
    branchName: typeof branch?.name === 'string' ? branch.name : null,
    actorUserId: actorId,
  });
  return true;
}

export interface RunResetInput {
  readonly companyId: string;
  readonly scopes: readonly ResetScope[];
  readonly reason: string;
  readonly actor: { readonly id: string; readonly source: 'shop' | 'platform' };
  /** Defaults to the provisioning path; a test passes its own. */
  readonly reseedChart?: ReseedChart;
}

export interface RunResetResult {
  readonly scopes: ResetScope[];
  readonly erased: ResetCount[];
  readonly rows: number;
  readonly backupRunId: string;
  readonly backupAt: string;
  readonly closureId: string;
  /** True when the accounts were erased and the default chart was put back. */
  readonly chartReseeded: boolean;
}

/**
 * Backs up, closes the period, erases, and says what it did.
 *
 * The order is the whole point: a backup that did not land stops the reset
 * before a single row is removed, and the closure record is written before the
 * rows go so the period ends with a name and a backup attached to it.
 */
export async function runReset(db: Db, input: RunResetInput): Promise<RunResetResult> {
  const scopes = input.scopes.filter(isResetScope);
  if (scopes.length === 0) throw new NoScopesChosenError();

  const before = await previewReset(db, input.companyId, scopes);

  const backup = await getRollingBackupService(db).run(input.companyId, 'manual');
  if (!backup.run || !backup.run.ok) {
    throw new ResetBlockedByBackupError(
      backup.run?.error ?? 'the backup service did not report a written file',
    );
  }

  const now = new Date();
  const closure = {
    _id: `closure-${input.companyId}-${now.getTime()}`,
    company_id: input.companyId,
    closed_at: now,
    scopes,
    rows_erased: before.rows,
    backup_run_id: backup.run.id,
    backup_at: backup.run.finishedAt ?? now.toISOString(),
    actor_id: input.actor.id,
    actor_source: input.actor.source,
    reason: input.reason,
  };
  await db.collection('period_closures').insertOne(closure as never);

  const erased: ResetCount[] = [];
  for (const scope of scopes) {
    const plan = SCOPE_PLANS[scope];
    for (const child of plan.children) {
      const ids = await parentIds(db, child.parent, input.companyId);
      if (ids.length === 0) {
        erased.push({ collection: child.collection, rows: 0 });
        continue;
      }
      const removed = await db
        .collection(child.collection)
        .deleteMany({ [child.parentField]: { $in: ids } } as never);
      erased.push({ collection: child.collection, rows: removed.deletedCount ?? 0 });
    }
    for (const collection of plan.collections) {
      const result = await db.collection(collection).deleteMany({ company_id: input.companyId });
      erased.push({ collection, rows: result.deletedCount ?? 0 });
    }
  }

  // The chart goes with the books, and a shop without one cannot post a sale, so
  // it is put back from the path that provisions a new client. A reset that
  // cannot do that says so instead of leaving the shop unable to trade.
  let chartReseeded = false;
  if (scopes.includes('accounts')) {
    const reseed = input.reseedChart ?? ((companyId, actorId) => reseedChartFromProvisioning(db, companyId, actorId));
    chartReseeded = await reseed(input.companyId, input.actor.id);
    await db
      .collection('period_closures')
      .updateOne(
        { _id: closure._id } as never,
        { $set: { chart_reseeded: chartReseeded } } as never,
      );
  }

  return {
    scopes: [...scopes],
    erased,
    rows: erased.reduce((total, count) => total + count.rows, 0),
    backupRunId: backup.run.id,
    backupAt: closure.backup_at as string,
    closureId: closure._id,
    chartReseeded,
  };
}
