import { describe, it, expect } from 'vitest';
import { estimateFootprint, INSTANCE_BASELINE_BYTES, MONGOD_EMPTY_INSTANCE_BYTES } from './footprint';
import { loadExpectedSchema } from './schema-manifest';

describe('footprint estimate', () => {
  const schema = loadExpectedSchema();

  it('accounts for every collection and index in the manifest', () => {
    const breakdown = estimateFootprint(schema);
    expect(breakdown.collections).toBe(schema.totals.collections);
    expect(breakdown.indexes).toBe(schema.totals.indexes);
    expect(breakdown.requiredBytes).toBe(
      breakdown.instanceBaselineBytes +
        breakdown.documentBytes +
        breakdown.indexBytes +
        breakdown.headroomBytes,
    );
  });

  it('never asks for less than the engine baseline', () => {
    expect(INSTANCE_BASELINE_BYTES).toBeGreaterThanOrEqual(MONGOD_EMPTY_INSTANCE_BYTES);
    expect(estimateFootprint(schema).requiredBytes).toBeGreaterThan(INSTANCE_BASELINE_BYTES);
  });

  it('explains itself in the installer message', () => {
    const breakdown = estimateFootprint(schema);
    expect(breakdown.explanation).toContain('database engine');
    expect(breakdown.explanation).toContain('indexes');
    expect(breakdown.explanation).toContain('headroom');
  });

  it('grows with the data profile', () => {
    const small = estimateFootprint(schema, {
      name: 'tiny',
      description: 'tiny',
      documentsPerCollection: {},
      defaultDocuments: 10,
    });
    const large = estimateFootprint(schema, {
      name: 'large',
      description: 'large',
      documentsPerCollection: {},
      defaultDocuments: 10_000,
    });
    expect(large.requiredBytes).toBeGreaterThan(small.requiredBytes);
  });
});
