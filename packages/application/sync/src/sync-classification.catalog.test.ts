import { describe, it, expect } from 'vitest';
import { HybridLogicalClock } from '@packages/shared-kernel';
import {
  ALL_SYNC_CLASSIFICATIONS,
  CATALOG_SYNC_CLASSIFICATIONS,
  HLC_MERGE_COLLECTIONS,
  getSyncClass,
  isAppendOnly,
  usesFieldLevelHlc,
} from './sync-classification';
import { ClassBMergeService } from '@packages/domain-sync';
import type { FieldState } from '@packages/domain-sync';

const hlc = (time: number, logical: number, nodeId: string) =>
  new HybridLogicalClock(time, logical, nodeId);

describe('sync classification — Categories & Units', () => {
  it('declares categories and units as Class B', () => {
    expect(getSyncClass('categories')).toBe('B');
    expect(getSyncClass('units')).toBe('B');
    expect(usesFieldLevelHlc('categories')).toBe(true);
    expect(usesFieldLevelHlc('units')).toBe(true);
    expect(isAppendOnly('categories')).toBe(false);
  });

  it('keeps append-only collections out of the HLC merge set', () => {
    expect(isAppendOnly('audit_entries')).toBe(true);
    expect(HLC_MERGE_COLLECTIONS).not.toContain('audit_entries');
    expect(HLC_MERGE_COLLECTIONS).toContain('categories');
    expect(HLC_MERGE_COLLECTIONS).toContain('units');
  });

  it('declares every Class B collection once', () => {
    const names = ALL_SYNC_CLASSIFICATIONS.map((d) => d.collection);
    expect(new Set(names).size).toBe(names.length);
    expect(CATALOG_SYNC_CLASSIFICATIONS.every((d) => d.syncClass === 'B')).toBe(true);
  });

  it('still defaults an unknown collection to Class B', () => {
    expect(getSyncClass('something_new')).toBe('B');
  });
});

describe('Class B field-level HLC merge on a category', () => {
  it('applies the causally later edit and keeps the other fields', () => {
    const current: Record<string, FieldState> = {
      name: { value: 'Drinks', hlc: hlc(10, 0, 'A') },
      sortOrder: { value: 1, hlc: hlc(10, 0, 'A') },
    };
    const incoming: Record<string, FieldState> = {
      name: { value: 'Beverages', hlc: hlc(12, 0, 'B') },
    };

    const { merged, conflicts } = ClassBMergeService.merge('categories', 'cat-1', current, incoming);

    expect(conflicts).toHaveLength(0);
    expect(merged.name.value).toBe('Beverages');
    expect(merged.sortOrder.value).toBe(1);
  });

  it('raises a conflict when two devices edit the same field concurrently', () => {
    const current: Record<string, FieldState> = {
      parentId: { value: 'root', hlc: hlc(10, 0, 'A') },
    };
    const incoming: Record<string, FieldState> = {
      parentId: { value: 'drinks', hlc: hlc(10, 0, 'B') },
    };

    const { merged, conflicts } = ClassBMergeService.merge(
      'categories',
      'cat-1',
      current,
      incoming,
    );

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].field).toBe('parentId');
    expect(conflicts[0].localValue).toBe('root');
    expect(conflicts[0].remoteValue).toBe('drinks');
    expect(merged.parentId.value).toBe('root');
  });

  it('merges a unit conversion factor independently of its name', () => {
    const current: Record<string, FieldState> = {
      name: { value: 'Kilogram', hlc: hlc(20, 1, 'A') },
      conversionFactor: { value: 1000, hlc: hlc(20, 1, 'A') },
    };
    const incoming: Record<string, FieldState> = {
      conversionFactor: { value: 1000, hlc: hlc(20, 2, 'A') },
      name: { value: 'Kilogram', hlc: hlc(20, 2, 'A') },
    };

    const { merged, conflicts } = ClassBMergeService.merge('units', 'unit-1', current, incoming);

    expect(conflicts).toHaveLength(0);
    expect(merged.conversionFactor.value).toBe(1000);
    expect(merged.name.value).toBe('Kilogram');
  });
});
