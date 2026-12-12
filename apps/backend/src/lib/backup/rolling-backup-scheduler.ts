import { Db } from 'mongodb';
import {
  RollingBackupRun,
  RollingBackupRunLog,
  RollingBackupService,
  isDailyBackupDue,
  lastDailyOccurrence,
  nextDailyRunAt,
} from '@packages/application-backup';
import {
  getRollingBackupService,
  MongoRollingBackupRunLog,
  MongoRollingBackupSettings,
  RollingBackupSettings,
} from './rolling-backup';

/**
 * The daily trigger, for every shop this deployment holds.
 *
 * On a desktop install that is one shop. On the server deployment it is every
 * client, each with its own file and its own daily time.
 *
 * The check is "has the last scheduled time passed since the last good backup",
 * not "has it been 24 hours". A shop that shuts at six and opens at nine missed
 * its 2am run entirely; on the 24-hour rule it would never be backed up. On this
 * rule it gets one as soon as it opens, labelled `catch-up` so the screen can say
 * why a backup appeared at 9am.
 */

/** A run more than this long after its scheduled time is a catch-up, not a punctual run. */
const CATCH_UP_AFTER_MS = 60 * 60 * 1000;

export interface DueBackupResult {
  readonly companyId: string;
  readonly due: boolean;
  readonly trigger?: 'daily' | 'catch-up';
  readonly ok?: boolean;
  readonly error?: string;
}

export interface RollingBackupScheduleDeps {
  companies(): Promise<string[]>;
  settings: { load(companyId: string): Promise<RollingBackupSettings> };
  log: Pick<RollingBackupRunLog, 'recent'>;
  service: Pick<RollingBackupService, 'run'>;
}

function lastSuccessOf(runs: readonly RollingBackupRun[]): RollingBackupRun | null {
  return runs.find((run) => run.ok) ?? null;
}

/** Runs the daily backup for every company that is owed one. Never throws per company. */
export async function runDueRollingBackups(
  deps: RollingBackupScheduleDeps,
  now: Date = new Date(),
): Promise<DueBackupResult[]> {
  const companies = await deps.companies();
  const results: DueBackupResult[] = [];

  for (const companyId of companies) {
    try {
      const settings = await deps.settings.load(companyId);
      const runs = await deps.log.recent(companyId, 20);
      const lastSuccess = lastSuccessOf(runs);

      if (!isDailyBackupDue(now, lastSuccess?.finishedAt ?? null, settings.dailyAt)) {
        results.push({ companyId, due: false });
        continue;
      }

      const occurrence = lastDailyOccurrence(now, settings.dailyAt).getTime();
      const trigger = now.getTime() - occurrence > CATCH_UP_AFTER_MS ? 'catch-up' : 'daily';
      const outcome = await deps.service.run(companyId, trigger);
      results.push({
        companyId,
        due: true,
        trigger,
        ok: outcome.run?.ok ?? false,
        error: outcome.run?.error,
      });
    } catch (error) {
      // One shop's failure is not the next shop's problem: keep going and record it.
      results.push({
        companyId,
        due: true,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return results;
}

/** The soonest scheduled time across all companies, so the timer wakes once for all. */
export async function nextSchedulerWake(
  deps: Pick<RollingBackupScheduleDeps, 'companies' | 'settings'>,
  now: Date = new Date(),
): Promise<Date> {
  const companies = await deps.companies();
  let earliest: Date | null = null;

  for (const companyId of companies) {
    const settings = await deps.settings.load(companyId);
    const next = nextDailyRunAt(now, settings.dailyAt);
    if (!earliest || next.getTime() < earliest.getTime()) earliest = next;
  }

  // No companies yet: look again in an hour rather than spinning.
  return earliest ?? new Date(now.getTime() + 60 * 60 * 1000);
}

export function mongoScheduleDeps(db: Db): RollingBackupScheduleDeps {
  return {
    companies: async () => {
      const docs = await db
        .collection('companies')
        .find({}, { projection: { _id: 1 } })
        .toArray();
      return docs.map((doc) => String(doc._id));
    },
    settings: new MongoRollingBackupSettings(db),
    log: new MongoRollingBackupRunLog(db),
    service: getRollingBackupService(db),
  };
}

/** Longest the timer will sleep before re-reading the schedule. */
const MAX_SLEEP_MS = 6 * 60 * 60 * 1000;

let timer: ReturnType<typeof setTimeout> | null = null;
let ticking = false;

/**
 * Starts the daily timer once per process. Safe to call from every route: a
 * second call does nothing.
 */
export function ensureRollingBackupScheduler(db: Db): void {
  if (timer || ticking) return;
  void scheduleNext(db);
}

export function stopRollingBackupSchedulerForTests(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  ticking = false;
}

async function scheduleNext(db: Db): Promise<void> {
  let delay = MAX_SLEEP_MS;
  try {
    const now = new Date();
    const wake = await nextSchedulerWake(mongoScheduleDeps(db), now);
    delay = Math.max(1_000, Math.min(wake.getTime() - now.getTime(), MAX_SLEEP_MS));
  } catch {
    // An unreachable database must not stop the app from running; retry later.
    delay = 10 * 60 * 1000;
  }

  timer = setTimeout(() => {
    timer = null;
    void tick(db);
  }, delay);
  // A pending timer is not a reason to keep the process alive.
  (timer as { unref?: () => void }).unref?.();
}

async function tick(db: Db): Promise<void> {
  ticking = true;
  try {
    await runDueRollingBackups(mongoScheduleDeps(db), new Date());
  } catch (error) {
    console.error('[backup] the daily rolling backup could not run:', error);
  } finally {
    ticking = false;
    void scheduleNext(db);
  }
}

/**
 * Called when the app opens. Starts the timer and takes the backup that was
 * missed while the shop was closed, if there is one.
 */
export async function startRollingBackupSession(
  db: Db,
  companyId: string,
  now: Date = new Date(),
): Promise<{ scheduled: boolean; nextDailyAt: string; catchUp: DueBackupResult | null }> {
  ensureRollingBackupScheduler(db);

  const deps = mongoScheduleDeps(db);
  const settings = await deps.settings.load(companyId);
  const next = nextDailyRunAt(now, settings.dailyAt);

  const runs = await deps.log.recent(companyId, 20);
  if (!isDailyBackupDue(now, lastSuccessOf(runs)?.finishedAt ?? null, settings.dailyAt)) {
    return { scheduled: true, nextDailyAt: next.toISOString(), catchUp: null };
  }

  const outcome = await deps.service.run(companyId, 'catch-up');
  return {
    scheduled: true,
    nextDailyAt: next.toISOString(),
    catchUp: {
      companyId,
      due: true,
      trigger: 'catch-up',
      ok: outcome.run?.ok ?? false,
      error: outcome.run?.error,
    },
  };
}
