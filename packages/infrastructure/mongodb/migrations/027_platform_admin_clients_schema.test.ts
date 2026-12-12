import { describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import * as migration from './027_platform_admin_clients_schema';

/**
 * No MongoDB server is available here, so this pins the validator the
 * migration submits rather than proving the server accepts it. The two things
 * that matter are that `pos_limits` is declared on `companies` (the collection
 * is `additionalProperties: false`, so an undeclared field is rejected) and
 * that `platform_admin_actions` accepts the columns the append-only repository
 * actually writes.
 */
function recordingDb(): { db: Db; created: Array<{ name: string; validator: any }>; modified: Array<{ name: string; validator: any }>; unset: string[] } {
  const created: Array<{ name: string; validator: any }> = [];
  const modified: Array<{ name: string; validator: any }> = [];
  const unset: string[] = [];

  const db = {
    listCollections: () => ({ toArray: async () => [] }),
    createCollection: vi.fn(async (name: string, options: any) => {
      created.push({ name, validator: options.validator.$jsonSchema });
      return {} as never;
    }),
    command: vi.fn(async () => ({})),
    collection: () => ({
      updateMany: async (_filter: unknown, update: any) => {
        unset.push(Object.keys(update.$unset ?? {}).join(','));
        return { acknowledged: true };
      },
    }),
  } as unknown as Db;

  return { db, created, modified, unset };
}

describe('migration 023 — platform admin client schema', () => {
  it('declares pos_limits on companies so the write is accepted', async () => {
    const { db, created } = recordingDb();
    await migration.up(db);

    const companies = created.find((c) => c.name === 'companies');
    expect(companies).toBeDefined();
    const limits = companies!.validator.properties.pos_limits;
    expect(limits.properties.allowed_pos_terminals).toEqual({ bsonType: 'int', minimum: 0 });
    expect(limits.properties.allow_multiple_pos).toEqual({ bsonType: 'bool' });
    expect(limits.additionalProperties).toBe(false);
  });

  it('lets platform_admin_actions store the actor, target and snapshots', async () => {
    const { db, created } = recordingDb();
    await migration.up(db);

    const actions = created.find((c) => c.name === 'platform_admin_actions');
    expect(actions).toBeDefined();
    const properties = actions!.validator.properties;
    expect(Object.keys(properties)).toEqual(
      expect.arrayContaining(['admin_id', 'target_company_id', 'before_json', 'after_json', 'reason']),
    );
    expect(properties.reason.minLength).toBe(1);
  });

  it('rolls back by dropping the field it added', async () => {
    const { db, unset } = recordingDb();
    await migration.down(db);
    expect(unset).toEqual(['pos_limits']);
  });
});
