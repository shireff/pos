import { describe, expect, it } from 'vitest';
import { countAboveThreshold, percentile, roundMs, summarize } from './benchmark-stats';

function range(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index + 1);
}

describe('benchmark-stats — nearest-rank percentiles', () => {
  it('returns the observed sample at the rank position, not an interpolation', () => {
    const samples = range(100);
    expect(percentile(samples, 0.5)).toBe(50);
    expect(percentile(samples, 0.95)).toBe(95);
    expect(percentile(samples, 0.99)).toBe(99);
    expect(percentile(samples, 1)).toBe(100);
  });

  it('handles a single sample and the smallest possible sample set', () => {
    expect(percentile([7], 0.99)).toBe(7);
    expect(percentile([3, 1], 0.5)).toBe(1);
    expect(percentile([3, 1], 0.99)).toBe(3);
  });

  it('does not mutate the caller sample array', () => {
    const samples = [5, 1, 3];
    percentile(samples, 0.5);
    summarize(samples);
    expect(samples).toEqual([5, 1, 3]);
  });

  it('rejects empty samples and out-of-range fractions', () => {
    expect(() => percentile([], 0.5)).toThrow(/at least one sample/);
    expect(() => summarize([])).toThrow(/at least one sample/);
    expect(() => percentile([1], 0)).toThrow(/fraction/);
    expect(() => percentile([1], 1.5)).toThrow(/fraction/);
  });
});

describe('benchmark-stats — summaries', () => {
  it('summarizes min, percentiles, max and mean', () => {
    const summary = summarize([10, 20, 30, 40]);
    expect(summary.count).toBe(4);
    expect(summary.minMs).toBe(10);
    expect(summary.p50Ms).toBe(20);
    expect(summary.p95Ms).toBe(40);
    expect(summary.p99Ms).toBe(40);
    expect(summary.maxMs).toBe(40);
    expect(summary.meanMs).toBe(25);
  });

  it('rounds to microsecond precision without losing ordering', () => {
    const summary = summarize([1.00049, 1.00051]);
    expect(summary.minMs).toBe(1);
    expect(summary.maxMs).toBe(1.001);
    expect(roundMs(1.0004)).toBe(1);
  });

  it('counts samples strictly above a threshold', () => {
    expect(countAboveThreshold([100, 300, 301, 900], 300)).toBe(2);
    expect(countAboveThreshold([1, 2, 3], 300)).toBe(0);
  });
});
