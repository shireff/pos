/**
 * Latency statistics shared by the Phase 19 benchmark harnesses.
 *
 * Percentiles use the nearest-rank method over the sorted sample set: the value
 * reported for p99 is an actually observed measurement, never an interpolation
 * between two measurements. That matters because the NFR-1 exit gate is written
 * against p99 (plan/phase-19-performance-optimization/CHECKLIST.md).
 */

export interface LatencySummary {
  /** Number of measured samples. */
  count: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  meanMs: number;
}

const MICROSECONDS_PER_MS = 1000;

/** Rounds a millisecond value to microsecond precision for reporting. */
export function roundMs(valueMs: number): number {
  return Math.round(valueMs * MICROSECONDS_PER_MS) / MICROSECONDS_PER_MS;
}

/**
 * Nearest-rank percentile.
 *
 * @param samplesMs raw samples in milliseconds (order does not matter)
 * @param fraction  0.5 for p50, 0.95 for p95, 0.99 for p99 (must be in (0, 1])
 */
export function percentile(samplesMs: readonly number[], fraction: number): number {
  if (samplesMs.length === 0) {
    throw new Error('percentile() requires at least one sample');
  }
  if (!(fraction > 0 && fraction <= 1)) {
    throw new Error(`percentile() fraction must be in (0, 1], received ${fraction}`);
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const rank = Math.ceil(fraction * sorted.length);
  const index = Math.min(Math.max(rank - 1, 0), sorted.length - 1);
  return sorted[index];
}

export function summarize(samplesMs: readonly number[]): LatencySummary {
  if (samplesMs.length === 0) {
    throw new Error('summarize() requires at least one sample');
  }
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;
  for (const sample of samplesMs) {
    if (sample < min) min = sample;
    if (sample > max) max = sample;
    sum += sample;
  }
  return {
    count: samplesMs.length,
    minMs: roundMs(min),
    p50Ms: roundMs(percentile(samplesMs, 0.5)),
    p95Ms: roundMs(percentile(samplesMs, 0.95)),
    p99Ms: roundMs(percentile(samplesMs, 0.99)),
    maxMs: roundMs(max),
    meanMs: roundMs(sum / samplesMs.length),
  };
}

/** Number of samples strictly above a threshold — used to show how far a run sits from a target. */
export function countAboveThreshold(samplesMs: readonly number[], thresholdMs: number): number {
  let above = 0;
  for (const sample of samplesMs) {
    if (sample > thresholdMs) above += 1;
  }
  return above;
}

/** One-line rendering of a summary for harness output. */
export function formatSummary(summary: LatencySummary): string {
  return [
    `n=${summary.count}`,
    `min=${summary.minMs.toFixed(3)}ms`,
    `p50=${summary.p50Ms.toFixed(3)}ms`,
    `p95=${summary.p95Ms.toFixed(3)}ms`,
    `p99=${summary.p99Ms.toFixed(3)}ms`,
    `max=${summary.maxMs.toFixed(3)}ms`,
    `mean=${summary.meanMs.toFixed(3)}ms`,
  ].join(' ');
}
