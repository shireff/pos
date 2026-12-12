import {
  BacklogPaginator,
  type BacklogSource,
  type InboxStore,
} from '@packages/application-sync';
import { SyncEvent } from '@packages/domain-sync';
import { HybridLogicalClock } from '@packages/shared-kernel';
import {
  captureEnvironment,
  compareToReferenceProfile,
  INDICATIVE_ONLY_NOTICE,
  type BenchmarkEnvironment,
  type ReferenceProfileComparison,
} from './benchmark-environment';

/**
 * Sync backlog catch-up harness — Phase 19 (plan/phase-19-performance-optimization).
 *
 * A device that was offline for four weeks comes back with a large pending-event
 * backlog. TESTS.md sets the budget: catch-up of a 30-day backlog must complete
 * within 60 seconds and stay under 200MB. This harness replays a synthetic
 * backlog through the production BacklogPaginator and an in-memory inbox, and
 * measures wall time, page count and peak heap growth.
 *
 * What it does not measure: MongoDB latency for the inbox append and the backlog
 * pull (both are in memory here), the UI thread, or the actual per-event apply
 * work in the replica store. It measures the paginator's loop and its memory
 * behaviour, which is what the phase's "does backlog processing block the UI"
 * question needs first.
 */

export const SYNC_BACKLOG_TIME_BUDGET_MS = 60_000;
export const SYNC_BACKLOG_MEMORY_BUDGET_MB = 200;

/** Four weeks of a busy till: about 20,000 events (≈700 sales a day). */
export const DEFAULT_BACKLOG_EVENTS = 20_000;
export const DEFAULT_PAGE_SIZE = 100;

export interface SyncBacklogBenchmarkOptions {
  events?: number;
  pageSize?: number;
  seed?: number;
}

export interface SyncBacklogBenchmarkReport {
  indicativeOnly: true;
  notice: string;
  environment: BenchmarkEnvironment;
  referenceProfile: ReferenceProfileComparison;
  backlog: {
    events: number;
    pageSize: number;
    pages: number;
    /** Four weeks of an offline device, expressed as events per day. */
    eventsPerDay: number;
  };
  catchUpMs: number;
  eventsPerSecond: number;
  /** Heap the backlog itself occupies once built. */
  backlogHeapMb: number;
  /** Heap the catch-up added on top of that. */
  peakHeapGrowthMb: number;
  withinTimeBudget: boolean;
  withinMemoryBudget: boolean;
  timeBudgetMs: number;
  memoryBudgetMb: number;
  notes: string[];
}

const BYTES_PER_MB = 1024 * 1024;

function buildBacklog(count: number, deviceId: string, companyId: string): SyncEvent[] {
  const clock = HybridLogicalClock.generateInitial(deviceId);
  const events: SyncEvent[] = [];
  for (let index = 0; index < count; index += 1) {
    events.push(
      SyncEvent.create({
        eventType: index % 5 === 0 ? 'StockAdjusted' : 'OrderCompleted',
        payload: { sequence: index, grandTotalPiasters: 1000 + index },
        hlcTimestamp: clock,
        deviceId,
        companyId,
      }),
    );
  }
  return events;
}

/** A backlog source that behaves like a paged server cursor over one device's events. */
function buildSource(events: readonly SyncEvent[], companyId: string): BacklogSource {
  const positionByEventId = new Map<string, number>();
  events.forEach((event, index) => positionByEventId.set(event.eventId, index));

  return {
    async pull(since: string | null, limit: number, pulledForCompany: string): Promise<SyncEvent[]> {
      if (pulledForCompany !== companyId) return [];
      const start = since === null ? 0 : (positionByEventId.get(since) ?? -1) + 1;
      return events.slice(start, start + limit);
    },
  };
}

function buildInbox(): { inbox: InboxStore; size: () => number } {
  const stored: SyncEvent[] = [];
  const inbox: InboxStore = {
    async append(event: SyncEvent) {
      stored.push(event);
    },
    async getPending() {
      return stored.filter((event) => event.status === 'pending');
    },
    async markApplied() {
      return undefined;
    },
    async markConflict() {
      return undefined;
    },
  };
  return { inbox, size: () => stored.length };
}

export async function runSyncBacklogBenchmark(
  options: SyncBacklogBenchmarkOptions = {},
): Promise<SyncBacklogBenchmarkReport> {
  const eventCount = options.events ?? DEFAULT_BACKLOG_EVENTS;
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const deviceId = 'device-backlog-0001';
  const companyId = 'company-bench-0001';

  const heapBeforeBacklog = process.memoryUsage().heapUsed;
  const events = buildBacklog(eventCount, deviceId, companyId);
  const backlogHeapMb =
    Math.round(((process.memoryUsage().heapUsed - heapBeforeBacklog) / BYTES_PER_MB) * 10) / 10;
  const source = buildSource(events, companyId);
  const { inbox, size } = buildInbox();
  const paginator = new BacklogPaginator(source, inbox, pageSize);

  const baselineHeap = process.memoryUsage().heapUsed;
  let peakHeap = baselineHeap;

  const startedAt = performance.now();
  const pulled = await paginator.catchUp(companyId);
  const catchUpMs = performance.now() - startedAt;

  peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
  if (size() !== pulled) {
    throw new Error(
      `paginator reported ${pulled} events but the inbox holds ${size()}; the measurement is not trustworthy`,
    );
  }

  const environment = captureEnvironment();
  const referenceProfile = compareToReferenceProfile(environment);
  const peakHeapGrowthMb = Math.round(((peakHeap - baselineHeap) / BYTES_PER_MB) * 10) / 10;

  return {
    indicativeOnly: true,
    notice: INDICATIVE_ONLY_NOTICE,
    environment,
    referenceProfile,
    backlog: {
      events: eventCount,
      pageSize,
      pages: Math.ceil(eventCount / pageSize),
      eventsPerDay: Math.round(eventCount / 28),
    },
    catchUpMs: Math.round(catchUpMs * 1000) / 1000,
    eventsPerSecond: Math.round((pulled / catchUpMs) * 1000),
    backlogHeapMb,
    peakHeapGrowthMb,
    withinTimeBudget: catchUpMs < SYNC_BACKLOG_TIME_BUDGET_MS,
    withinMemoryBudget: peakHeapGrowthMb < SYNC_BACKLOG_MEMORY_BUDGET_MB,
    timeBudgetMs: SYNC_BACKLOG_TIME_BUDGET_MS,
    memoryBudgetMb: SYNC_BACKLOG_MEMORY_BUDGET_MB,
    notes: [
      'Inbox and backlog source are in memory: MongoDB append and pull latency are excluded.',
      'Per-event apply work in the replica store is not exercised; this measures the pagination loop.',
      `The paginator's default page size is ${DEFAULT_PAGE_SIZE}; the phase TODO asks for batches of 500.`,
      'The backlog is built before the clock starts, so backlogHeapMb is what it costs to hold and peakHeapGrowthMb is what the catch-up added. Both are sampled, not tracked, so a transient spike inside the loop can be missed.',
    ],
  };
}

export function formatSyncBacklogBenchmark(report: SyncBacklogBenchmarkReport): string {
  const lines: string[] = [];
  lines.push('Sync backlog catch-up benchmark — Phase 19 (4-week offline device)');
  lines.push('='.repeat(78));
  lines.push(report.notice);
  lines.push('');
  lines.push(
    `Environment:  ${report.environment.cpuCores} core(s), ${report.environment.totalMemoryGiB} GiB RAM, ` +
      `${report.environment.cpuModel}, node ${report.environment.nodeVersion}`,
  );
  lines.push(
    `Backlog:      ${report.backlog.events} events (~${report.backlog.eventsPerDay}/day), ` +
      `${report.backlog.pages} pages of ${report.backlog.pageSize}`,
  );
  lines.push(`Catch-up:     ${report.catchUpMs.toFixed(3)}ms (${report.eventsPerSecond} events/s)`);
  lines.push(
    `Time budget:  ${report.catchUpMs.toFixed(0)}ms of ${report.timeBudgetMs}ms — ` +
      (report.withinTimeBudget ? 'within' : 'OVER'),
  );
  lines.push(`Memory:       backlog holds ${report.backlogHeapMb}MB; catch-up added ${report.peakHeapGrowthMb}MB`);
  lines.push(
    `Memory budget: ${report.peakHeapGrowthMb}MB of ${report.memoryBudgetMb}MB for the catch-up — ` +
      (report.withinMemoryBudget ? 'within' : 'OVER'),
  );
  lines.push('');
  lines.push('Notes:');
  for (const note of report.notes) {
    lines.push(`  - ${note}`);
  }
  return lines.join('\n');
}
