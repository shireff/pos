import { describe, expect, it } from 'vitest';
import type { RollingBackupRun } from '@packages/application-backup';
import {
  nextSchedulerWake,
  runDueRollingBackups,
  type RollingBackupScheduleDeps,
} from './rolling-backup-scheduler';
import { DEFAULT_ROLLING_SETTINGS, type RollingBackupSettings } from './rolling-backup';

/**
 * The daily time is a wall clock in the shop, so the tests are written in local
 * time too: a fixed UTC offset in the expectations would pass in one timezone
 * and fail in another.
 */
function at(year: number, month: number, day: number, hour: number, minute = 0): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

function run(overrides: Partial<RollingBackupRun>): RollingBackupRun {
  return {
    id: `run-${Math.random().toString(36).slice(2)}`,
    companyId: 'company-1',
    trigger: 'daily',
    startedAt: at(2026, 12, 11, 18).toISOString(),
    finishedAt: at(2026, 12, 11, 18).toISOString(),
    ok: true,
    ...overrides,
  };
}

interface HarnessOptions {
  companies: string[];
  runs?: Record<string, RollingBackupRun[]>;
  settings?: Record<string, RollingBackupSettings>;
  failing?: string[];
}

function harness(options: HarnessOptions) {
  const calls: Array<{ companyId: string; trigger: string }> = [];
  const deps: RollingBackupScheduleDeps = {
    companies: async () => options.companies,
    settings: {
      load: async (companyId: string) => options.settings?.[companyId] ?? DEFAULT_ROLLING_SETTINGS,
    },
    log: {
      recent: async (companyId: string) => options.runs?.[companyId] ?? [],
    },
    service: {
      run: async (companyId: string, trigger: string) => {
        if (options.failing?.includes(companyId)) throw new Error('the disk is full');
        calls.push({ companyId, trigger });
        return {
          status: 'ran' as const,
          run: run({ companyId, trigger: trigger as RollingBackupRun['trigger'] }),
        };
      },
    },
  };
  return { deps, calls };
}

describe('the daily rolling backup', () => {
  it('backs up a shop that was closed at its scheduled time, and says so', async () => {
    // Yesterday evening was the last backup; the app opens at nine.
    const h = harness({
      companies: ['company-1'],
      runs: { 'company-1': [run({ finishedAt: at(2026, 12, 11, 18).toISOString() })] },
    });

    const results = await runDueRollingBackups(h.deps, at(2026, 12, 12, 9));

    expect(results[0]).toMatchObject({ companyId: 'company-1', due: true, trigger: 'catch-up' });
    expect(h.calls).toEqual([{ companyId: 'company-1', trigger: 'catch-up' }]);
  });

  it('runs on time when the shop is open at the scheduled hour', async () => {
    const h = harness({
      companies: ['company-1'],
      runs: { 'company-1': [run({ finishedAt: at(2026, 12, 11, 2).toISOString() })] },
    });

    const results = await runDueRollingBackups(h.deps, at(2026, 12, 12, 2, 5));

    expect(results[0]).toMatchObject({ due: true, trigger: 'daily' });
  });

  it('does not take a second backup once the day already has one', async () => {
    const h = harness({
      companies: ['company-1'],
      runs: { 'company-1': [run({ finishedAt: at(2026, 12, 12, 2).toISOString() })] },
    });

    const results = await runDueRollingBackups(h.deps, at(2026, 12, 12, 15));

    expect(results[0]).toEqual({ companyId: 'company-1', due: false });
    expect(h.calls).toHaveLength(0);
  });

  it('reads each shop’s own daily time', async () => {
    const h = harness({
      companies: ['early', 'late'],
      runs: {
        early: [run({ companyId: 'early', finishedAt: at(2026, 12, 11, 1).toISOString() })],
        late: [run({ companyId: 'late', finishedAt: at(2026, 12, 11, 23, 30).toISOString() })],
      },
      settings: {
        early: { dailyAt: '02:00', onSettingsChange: true, onAppClose: true },
        late: { dailyAt: '23:00', onSettingsChange: true, onAppClose: true },
      },
    });

    const results = await runDueRollingBackups(h.deps, at(2026, 12, 12, 9));

    expect(results.find((r) => r.companyId === 'early')?.due).toBe(true);
    expect(results.find((r) => r.companyId === 'late')?.due).toBe(false);
    expect(h.calls).toEqual([{ companyId: 'early', trigger: 'catch-up' }]);
  });

  it('keeps going when one shop fails', async () => {
    const h = harness({
      companies: ['broken', 'fine'],
      failing: ['broken'],
    });

    const results = await runDueRollingBackups(h.deps, at(2026, 12, 12, 9));

    expect(results.find((r) => r.companyId === 'broken')).toMatchObject({
      due: true,
      ok: false,
      error: 'the disk is full',
    });
    expect(h.calls).toEqual([{ companyId: 'fine', trigger: 'catch-up' }]);
  });

  it('ignores failed runs when asking whether a good one happened', async () => {
    const h = harness({
      companies: ['company-1'],
      runs: {
        'company-1': [
          run({ ok: false, finishedAt: at(2026, 12, 12, 2).toISOString() }),
          run({ ok: true, finishedAt: at(2026, 12, 11, 2).toISOString() }),
        ],
      },
    });

    const results = await runDueRollingBackups(h.deps, at(2026, 12, 12, 9));

    // The good run is from yesterday, so today's backup is still owed.
    expect(results[0].due).toBe(true);
  });

  it('wakes at the earliest time any shop needs', async () => {
    const h = harness({
      companies: ['a', 'b'],
      settings: {
        a: { dailyAt: '04:00', onSettingsChange: true, onAppClose: true },
        b: { dailyAt: '01:30', onSettingsChange: true, onAppClose: true },
      },
    });

    const wake = await nextSchedulerWake(h.deps, at(2026, 12, 12, 9));
    expect(wake.getTime()).toBe(at(2026, 12, 13, 1, 30).getTime());
  });
});
