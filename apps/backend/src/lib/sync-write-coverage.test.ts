/**
 * A route that writes a synced collection must publish, or the change stays on the
 * server.
 *
 * That is the defect this whole lane is about: the master panel wrote the tenant's
 * row, nothing published, and the shop kept reading the row it had. Fixing the one
 * writer does not stop the next one — a new settings endpoint is exactly the kind
 * of change that ships silently, because everything looks right from the server
 * side and the failure shows up at a counter days later.
 *
 * So this test reads the write endpoints and fails when one of them writes a
 * collection the sync engine replicates without publishing an event. It follows
 * relative imports, because a route usually delegates to a store in `lib/` and the
 * publish belongs there.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ALL_SYNC_CLASSIFICATIONS } from '@packages/application-sync';

const REPO = resolve(__dirname, '../../../..');

/** Collections the engine replicates: everything classified, plus the tenant row. */
const SYNCED_COLLECTIONS = [
  ...new Set([...ALL_SYNC_CLASSIFICATIONS.map((definition) => definition.collection), 'companies']),
];

/** Calls that change a document. A read is not a write. */
const WRITE_CALLS = ['updateOne', 'updateMany', 'insertOne', 'insertMany', 'replaceOne', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'bulkWrite'];

/** Anything that puts a change on the wire. */
const PUBLISH_CALLS = [
  'publishCompanyUpdate',
  'publishCompanySnapshot',
  'appendFieldLevelSyncEvent',
  'getDomainEventPublisher',
  'DomainEventPublisher',
];

export interface SourceFile {
  readonly path: string;
  readonly text: string;
}

function writesSyncedCollection(text: string): string[] {
  const found: string[] = [];
  for (const collection of SYNCED_COLLECTIONS) {
    const mentions = text.includes(`collection('${collection}')`) || text.includes(`collection<${collection}`) || text.includes(`collection<Record<string, unknown>>('${collection}')`);
    if (!mentions) continue;
    const changed = WRITE_CALLS.some((call) => text.includes(`.${call}(`));
    if (changed) found.push(collection);
  }
  return found;
}

/** The file plus the local modules it imports, so a store in `lib/` is included. */
function closure(files: readonly SourceFile[], entry: SourceFile, depth = 0): SourceFile[] {
  const seen = new Set<string>([entry.path]);
  const out = [entry];
  if (depth >= 3) return out;

  for (const match of entry.text.matchAll(/from\s+'(\.[^']+)'/g)) {
    const base = resolve(dirname(entry.path), match[1]);
    const candidate = [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(
      // In the tree, or among the sources under test (a fixture that is not on disk).
      (path) => files.some((file) => file.path === path) || existsSync(path),
    );
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    const source = files.find((file) => file.path === candidate) ?? {
      path: candidate,
      text: readFileSync(candidate, 'utf8'),
    };
    out.push(...closure(files, source, depth + 1));
  }
  return out;
}

/** Every write endpoint that changes a synced collection without publishing it. */
export function unpublishedSyncedWrites(files: readonly SourceFile[]): string[] {
  const offenders: string[] = [];

  for (const file of files) {
    const isRoute = /\/app\/api\/.*\/route\.ts$/.test(file.path) || /\/app\/api\/route\.ts$/.test(file.path);
    if (!isRoute) continue;

    const handlers = ['POST', 'PUT', 'PATCH', 'DELETE'].filter((method) =>
      new RegExp(`export\\s+async\\s+function\\s+${method}\\b`).test(file.text),
    );
    if (handlers.length === 0) continue;

    const reachable = closure(files, file);
    const written = [...new Set(reachable.flatMap((source) => writesSyncedCollection(source.text)))];
    if (written.length === 0) continue;

    const publishes = reachable.some((source) => PUBLISH_CALLS.some((call) => source.text.includes(call)));
    if (!publishes) {
      offenders.push(`${file.path.replace(`${REPO}/`, '')} writes ${written.join(', ')} (${handlers.join('/')}) and publishes nothing`);
    }
  }

  return offenders;
}

function walk(dir: string, files: SourceFile[] = []): SourceFile[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, files);
    else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
      files.push({ path: full, text: readFileSync(full, 'utf8') });
    }
  }
  return files;
}

describe('write endpoints of the master panel', () => {
  it('publish every change they make to a synced collection', () => {
    const files = walk(join(REPO, 'apps/backend/src/app/api'));
    expect(unpublishedSyncedWrites(files)).toEqual([]);
  });

  it('reports a route that writes the tenant row and publishes nothing', () => {
    // The guard has to be able to fail, or it is decoration. This is the shape of
    // the write that started this lane.
    const offenders = unpublishedSyncedWrites([
      {
        path: `${REPO}/apps/backend/src/app/api/platform-admin/clients/[companyId]/settings/route.ts`,
        text: `
          import { MongoCompanySettingsStore } from '../../../../../../lib/settings-store';
          export async function PATCH(request) {
            await new MongoCompanySettingsStore().save(companyId, body);
          }
        `,
      },
      {
        path: `${REPO}/apps/backend/src/lib/settings-store.ts`,
        text: `
          export class MongoCompanySettingsStore {
            async save(companyId: string, body: unknown) {
              await this.db.collection('companies').updateOne({ _id: companyId }, { $set: { settings: body } });
            }
          }
        `,
      },
    ]);

    expect(offenders).toHaveLength(1);
    expect(offenders[0]).toContain('writes companies');
  });

  it('accepts the same route once it publishes', () => {
    const offenders = unpublishedSyncedWrites([
      {
        path: `${REPO}/apps/backend/src/app/api/platform-admin/clients/[companyId]/settings/route.ts`,
        text: `
          import { MongoCompanySettingsStore } from '../../../../../../lib/settings-store';
          export async function PATCH(request) {
            await new MongoCompanySettingsStore().save(companyId, body);
          }
        `,
      },
      {
        path: `${REPO}/apps/backend/src/lib/settings-store.ts`,
        text: `
          import { publishCompanyUpdate } from './company-sync';
          export class MongoCompanySettingsStore {
            async save(companyId: string, body: unknown) {
              await this.db.collection('companies').updateOne({ _id: companyId }, { $set: { settings: body } });
              await publishCompanyUpdate({ companyId, fields: { settings: body } });
            }
          }
        `,
      },
    ]);

    expect(offenders).toEqual([]);
  });
});
