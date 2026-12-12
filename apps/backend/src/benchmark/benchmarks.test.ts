import { describe, expect, it } from 'vitest';
import { formatPosSaleBenchmarkReport, runPosSaleBenchmark } from './pos-sale-benchmark';
import {
  formatReportGenerationBenchmark,
  runReportGenerationBenchmark,
} from './report-generation-benchmark';
import {
  formatSyncBacklogBenchmark,
  runSyncBacklogBenchmark,
} from './sync-backlog-benchmark';

/**
 * Benchmark driver.
 *
 * The performance harnesses are opt-in: a normal `npm test` run skips them so CI
 * stays fast, and `RUN_BENCHMARKS=1 npx vitest run apps/backend/src/benchmark`
 * runs them and prints the report. They assert only that the harness produced a
 * coherent measurement — they never assert a latency gate, because a machine
 * that is not the NFR-1 reference profile cannot fail or pass NFR-1.
 */
const benchmarksEnabled = process.env.RUN_BENCHMARKS === '1';
const describeBenchmarks = benchmarksEnabled ? describe : describe.skip;

const BENCHMARK_TIMEOUT_MS = 600_000;

describeBenchmarks('performance benchmarks (opt-in, RUN_BENCHMARKS=1)', () => {
  it(
    'measures the POS sale path, cold and warm',
    async () => {
      const report = await runPosSaleBenchmark();

      console.log(formatPosSaleBenchmarkReport(report));

      expect(report.indicativeOnly).toBe(true);
      expect(report.cold.summary.count).toBe(report.cold.iterations);
      expect(report.warm.summary.count).toBe(report.warm.iterations);
      expect(report.warm.summary.p99Ms).toBeGreaterThanOrEqual(report.warm.summary.p50Ms);
      expect(report.repositoryOperations.length).toBeGreaterThan(0);
      expect(report.nfr.thresholdMs).toBe(300);
      if (!report.referenceProfile.isReferenceMachine) {
        expect(report.nfr.meetsGate).toBeNull();
        expect(report.nfr.gateEvaluable).toBe(false);
      }
    },
    BENCHMARK_TIMEOUT_MS,
  );

  it(
    'measures the report query path',
    async () => {
      const report = await runReportGenerationBenchmark();

      console.log(formatReportGenerationBenchmark(report));

      expect(report.indicativeOnly).toBe(true);
      expect(report.entries).toHaveLength(3);
      for (const entry of report.entries) {
        expect(entry.summary.count).toBe(entry.iterations);
        expect(entry.summary.p99Ms).toBeGreaterThanOrEqual(entry.summary.p50Ms);
      }
      expect(report.dataset.dailyRollups).toBeGreaterThan(0);
    },
    BENCHMARK_TIMEOUT_MS,
  );

  it(
    'measures a four-week sync backlog catch-up',
    async () => {
      const report = await runSyncBacklogBenchmark();

      console.log(formatSyncBacklogBenchmark(report));

      expect(report.indicativeOnly).toBe(true);
      expect(report.backlog.events).toBeGreaterThan(0);
      expect(report.backlog.pages).toBe(Math.ceil(report.backlog.events / report.backlog.pageSize));
      expect(report.eventsPerSecond).toBeGreaterThan(0);
      expect(report.catchUpMs).toBeLessThan(report.timeBudgetMs);
    },
    BENCHMARK_TIMEOUT_MS,
  );
});
