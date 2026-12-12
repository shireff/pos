import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import {
  DUPLICATE_NUMBER_PAIRS,
  MIGRATION_ORDER,
  migrationPrefix,
  orderMigrations,
} from './migration-registry';

const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'migrations',
);

function filesOnDisk(): string[] {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => (f.endsWith('.ts') || f.endsWith('.js')) && !f.includes('.test.'))
    .map((f) => f.replace(/\.[jt]s$/, ''))
    .sort();
}

describe('migration registry', () => {
  it('registers every migration file exactly once', () => {
    const onDisk = filesOnDisk();
    const registered = MIGRATION_ORDER.map((entry) => entry.name);

    expect(registered).toHaveLength(new Set(registered).size);
    expect([...registered].sort()).toEqual(onDisk);
  });

  it('preserves the alphabetical order the runner used before the registry existed', () => {
    const onDisk = filesOnDisk();
    expect(orderMigrations(onDisk)).toEqual(onDisk);
  });

  it('fails when two migrations share a number outside the documented pairs', () => {
    const allowed = new Set(DUPLICATE_NUMBER_PAIRS.flatMap((pair) => pair.names));
    const byPrefix = new Map<string, string[]>();

    for (const name of MIGRATION_ORDER.map((entry) => entry.name)) {
      const prefix = migrationPrefix(name);
      byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), name]);
    }

    const unapproved = [...byPrefix.entries()]
      .filter(([, names]) => names.length > 1)
      .filter(([, names]) => !names.every((name) => allowed.has(name)))
      .map(([prefix, names]) => `${prefix}: ${names.join(', ')}`);

    expect(unapproved).toEqual([]);
  });

  it('documents every allowed duplicate pair with a reason and both names', () => {
    for (const pair of DUPLICATE_NUMBER_PAIRS) {
      expect(pair.names).toHaveLength(2);
      expect(pair.reason.length).toBeGreaterThan(0);
      for (const name of pair.names) {
        expect(migrationPrefix(name)).toBe(pair.prefix);
        expect(MIGRATION_ORDER.some((entry) => entry.name === name)).toBe(true);
      }
    }
  });

  it('orders unregistered names after registered ones so a new file still runs', () => {
    const ordered = orderMigrations(['zzz_new_migration', '001_initial_schema']);
    expect(ordered).toEqual(['001_initial_schema', 'zzz_new_migration']);
  });
});
