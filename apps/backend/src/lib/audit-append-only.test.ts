/**
 * Phase 20 — Security audit: append-only enforcement on `audit_entries`
 * and `platform_admin_actions`.
 *
 * Rules under test:
 *   - docs/Security.md §5: "`audit_entries` is append-only and immutable —
 *     enforced via a database trigger forbidding UPDATE/DELETE".
 *   - docs/Security.md §11.4: "`platform_admin_actions` — a table that is
 *     append-only/immutable at the database trigger level, identical in
 *     mechanism to `audit_entries`".
 *   - Phase 20 TODO: "Append-only enforcement on audit_entries and
 *     platform_admin_actions — automated test" (prove an update and a delete
 *     are rejected).
 *
 * The suite runs without a MongoDB server, so it proves the guarantee at the
 * two layers that exist in code:
 *   1. runtime: the write paths (AuditLogger, PlatformAdminActionRecorder) and
 *      the sync engine can only append — asserted by exercising them, and
 *   2. static: the persistence layer declares a guard that rejects UPDATE and
 *      DELETE for the collection — the same mechanism already used for
 *      `stock_movement_events` and `credit_ledger_entries`.
 * The `stock_movement_events` assertion is the control: it shows the scanner
 * finds a guard that does exist, so a miss on the audit collections is a real
 * absence rather than a broken scan.
 */
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HybridLogicalClock, Identifier } from '@packages/shared-kernel';
import { SyncEvent, FieldState } from '@packages/domain-sync';
import { AuditEntry, AuditLogger, type AuditRepository } from '@packages/domain-audit';
import {
  PlatformAdminAction,
  PlatformAdminActionRecorder,
  type PlatformAdminActionRepository,
} from '@packages/domain-platform-admin';
import { InboxProcessor, classifyEvent } from '@packages/application-sync';
import {
  MongoAuditEntryRepository,
  MongoPlatformAdminActionRepository,
} from '@packages/infrastructure-mongodb/repositories/audit-append-only.repository';
import type {
  ConflictStore,
  IdempotencyStore,
  InboxStore,
  ReplicaStore,
} from '@packages/application-sync';

// ─── 1. Write paths only ever append ────────────────────────────────────────

/** Repository proxy that records which methods a use case touches. */
function spyingRepository<T extends object>(
  methods: Record<string, unknown>,
): {
  repo: T;
  touched: string[];
} {
  const touched: string[] = [];
  const repo = new Proxy(methods, {
    get(target, property: string) {
      touched.push(property);
      return target[property];
    },
  }) as unknown as T;
  return { repo, touched };
}

describe('audit write paths are append-only', () => {
  it('AuditLogger only ever calls record() on its repository', async () => {
    const { repo, touched } = spyingRepository<AuditRepository>({
      record: vi.fn().mockResolvedValue(undefined),
      findByEntity: vi.fn().mockResolvedValue([]),
      findByActor: vi.fn().mockResolvedValue([]),
    });

    const entry = await new AuditLogger(repo).log({
      companyId: 'company-1',
      actorUserId: 'user-1',
      actionCode: 'user.login',
      entityType: 'user',
      entityId: 'user-1',
      deviceId: 'device-1',
    });

    expect(touched).toEqual(['record']);
    expect(entry.id).toBeTruthy();
  });

  it('two audit entries for the same entity are separate records, never an overwrite', async () => {
    const record = vi.fn().mockResolvedValue(undefined);
    const logger = new AuditLogger({ record, findByEntity: vi.fn(), findByActor: vi.fn() });
    const props = {
      companyId: 'company-1',
      actorUserId: 'user-1',
      actionCode: 'user.login' as const,
      entityType: 'user',
      entityId: 'user-1',
      deviceId: 'device-1',
    };

    const first = await logger.log(props);
    const second = await logger.log(props);

    expect(record).toHaveBeenCalledTimes(2);
    expect(first.id).not.toEqual(second.id);
    expect(AuditEntry.reconstitute({ ...first }).id).toEqual(first.id);
  });

  it('PlatformAdminActionRecorder only ever calls record() on its repository', async () => {
    const { repo, touched } = spyingRepository<PlatformAdminActionRepository>({
      record: vi.fn().mockResolvedValue(undefined),
      findByCompany: vi.fn().mockResolvedValue([]),
      findByAdmin: vi.fn().mockResolvedValue([]),
    });

    await new PlatformAdminActionRecorder(repo).record({
      platformAdminId: 'admin-1',
      targetCompanyId: 'company-1',
      actionCode: 'account_locked',
      reason: 'support ticket 42',
    });

    expect(touched).toEqual(['record']);
    expect(PlatformAdminAction.record).toBeTypeOf('function');
  });
});

// ─── 2. The sync engine cannot mutate audit_entries ─────────────────────────

class MemInbox implements InboxStore {
  public events: SyncEvent[] = [];
  public applied = new Set<string>();
  public async append(event: SyncEvent): Promise<void> {
    this.events.push(event);
  }
  public async getPending(): Promise<SyncEvent[]> {
    return this.events.filter((event) => !this.applied.has(event.eventId));
  }
  public async markApplied(eventId: string): Promise<void> {
    this.applied.add(eventId);
  }
  public async markConflict(): Promise<void> {}
}

class MemIdempotency implements IdempotencyStore {
  private readonly applied = new Set<string>();
  public async isApplied(eventId: string): Promise<boolean> {
    return this.applied.has(eventId);
  }
  public async markApplied(eventId: string): Promise<void> {
    this.applied.add(eventId);
  }
}

class MemReplica implements ReplicaStore {
  public appended: { entityId: string }[] = [];
  public fieldStateWrites = 0;
  public async applyClassA(events: { entityId: string }[]): Promise<void> {
    this.appended.push(...events);
  }
  public async getFieldStates(): Promise<Record<string, FieldState>> {
    return {};
  }
  public async putFieldStates(): Promise<void> {
    this.fieldStateWrites += 1;
  }
}

const memConflicts: ConflictStore = {
  save: async () => undefined,
  findPending: async () => [],
  findById: async () => null,
};

function inboundEvent(entityType: string): SyncEvent {
  return SyncEvent.reconstitute(
    {
      eventId: Identifier.generate(),
      occurredAt: new Date().toISOString(),
      eventType: 'EntityUpdated',
      payload: {
        entityType,
        entityId: 'entry-1',
        eventType: 'StockAdjusted',
        signedQuantity: 0,
        fields: { action_code: { value: 'tampered', hlc: '1-0-node-1', nodeId: 'node-1' } },
      },
      companyId: 'company-1',
      deviceId: 'device-1',
      hlcTimestamp: new HybridLogicalClock(Date.now(), 0, 'node-1'),
    },
    'pending',
  );
}

describe('sync cannot rewrite an append-only audit collection', () => {
  it('classifies audit_entries as a Class A (append-only) collection', () => {
    expect(classifyEvent(inboundEvent('audit_entries'))).toBe('A');
  });

  it('applies an inbound audit_entries event as an append and never field-merges it', async () => {
    const inbox = new MemInbox();
    const replica = new MemReplica();
    await inbox.append(inboundEvent('audit_entries'));

    await new InboxProcessor({
      inbox,
      idempotency: new MemIdempotency(),
      replica,
      conflicts: memConflicts,
    }).processPending('company-1');

    expect(replica.fieldStateWrites).toBe(0);
    expect(replica.appended).toHaveLength(1);
  });
});

// ─── 3. Persistence-layer guard (static architecture check) ─────────────────

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');
const SCANNED_DIRS = ['packages', 'apps'];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name))
      out.push(full);
  }
  return out;
}

const GUARD_PATTERN = /([a-z_]+) is append-only: (UPDATE|DELETE) is not permitted/g;

/** collection → set of mutating operations the persistence layer rejects. */
function appendOnlyGuards(): Map<string, Set<string>> {
  const guards = new Map<string, Set<string>>();
  for (const dir of SCANNED_DIRS) {
    for (const file of sourceFiles(path.join(REPO_ROOT, dir))) {
      const source = fs.readFileSync(file, 'utf8');
      for (const match of source.matchAll(GUARD_PATTERN)) {
        const [, collection, operation] = match;
        const ops = guards.get(collection) ?? new Set<string>();
        ops.add(operation);
        guards.set(collection, ops);
      }
    }
  }
  return guards;
}

describe('persistence layer rejects UPDATE and DELETE on append-only collections', () => {
  it('audit_entries repository throws on UPDATE and on DELETE', async () => {
    const repo = new MongoAuditEntryRepository();

    await expect(repo.update('entry-1', { action_code: 'tampered' })).rejects.toThrow(
      /append-only: UPDATE/,
    );
    await expect(repo.delete('entry-1')).rejects.toThrow(/append-only: DELETE/);
  });

  it('platform_admin_actions repository throws on UPDATE and on DELETE', async () => {
    const repo = new MongoPlatformAdminActionRepository();

    await expect(repo.update('action-1', { reason: 'rewritten' })).rejects.toThrow(
      /append-only: UPDATE/,
    );
    await expect(repo.delete('action-1')).rejects.toThrow(/append-only: DELETE/);
  });

  const guards = appendOnlyGuards();

  it('control: stock_movement_events is guarded (proves the scan finds real guards)', () => {
    expect([...(guards.get('stock_movement_events') ?? [])].sort()).toEqual(['DELETE', 'UPDATE']);
  });

  it('audit_entries rejects UPDATE and DELETE', () => {
    expect(
      [...(guards.get('audit_entries') ?? [])].sort(),
      'no persistence-layer guard found for audit_entries (docs/Security.md §5)',
    ).toEqual(['DELETE', 'UPDATE']);
  });

  it('platform_admin_actions rejects UPDATE and DELETE', () => {
    expect(
      [...(guards.get('platform_admin_actions') ?? [])].sort(),
      'no persistence-layer guard found for platform_admin_actions (docs/Security.md §11.4)',
    ).toEqual(['DELETE', 'UPDATE']);
  });
});
