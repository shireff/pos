import { describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import * as migration from './027_platform_admin_clients_schema';

/**
 * No MongoDB server is available here, so this pins the validator the
 * migration submits rather than proving the server accepts it. The thing that
 * matters is that `platform_admin_actions` accepts the columns the append-only
 * repository actually writes — without that, no admin action can be recorded.
 */
function recordingDb(): { db: Db; created: Array<{ name: string; validator: any }> } {
  const created: Array<{ name: string; validator: any }> = [];
  const db = {
    listCollections: () => ({ toArray: async () => [] }),
    createCollection: vi.fn(async (name: string, options: any) => {
      created.push({ name, validator: options.validator.$jsonSchema });
      return {} as never;
    }),
    command: vi.fn(async () => ({})),
    collection: () => ({ updateMany: async () => ({ acknowledged: true }) }),
  } as unknown as Db;
  return { db, created };
}

describe('migration 027 — platform admin action schema', () => {
  it('lets platform_admin_actions store the actor, target and snapshots', async () => {
    const { db, created } = recordingDb();
    await migration.up(db);

    const actions = created.find((c) => c.name === 'platform_admin_actions');
    expect(actions).toBeDefined();
    const properties = actions!.validator.properties;
    expect(Object.keys(properties)).toEqual(
      expect.arrayContaining([
        'admin_id',
        'target_company_id',
        'before_json',
        'after_json',
        'reason',
      ]),
    );
    expect(properties.reason.minLength).toBe(1);
  });

  it('declares no point-of-sale field on companies', async () => {
    const { db, created } = recordingDb();
    await migration.up(db);

    expect(created.map((c) => c.name)).toEqual(['platform_admin_actions']);
  });
});
