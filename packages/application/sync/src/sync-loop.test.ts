import { describe, it, expect } from 'vitest';
import { SyncEvent, FieldState } from '@packages/domain-sync';
import { HybridLogicalClock } from '@packages/shared-kernel';
import { SyncLoop } from './sync-loop';
import { InMemoryIdempotencyStore } from './idempotency-store';
import type { ConflictStore, InboxStore, OutboxStore, ReplicaStore, SyncTransport } from './ports/engine.ports';

const hlc = (time: number, logical: number, nodeId: string) => new HybridLogicalClock(time, logical, nodeId);

function inbox(): InboxStore & { events: SyncEvent[] } {
  const events: SyncEvent[] = [];
  const applied = new Set<string>();
  return {
    events,
    async append(event) {
      events.push(event);
    },
    async getPending() {
      return events.filter((event) => !applied.has(event.eventId));
    },
    async markApplied(eventId) {
      applied.add(eventId);
    },
    async markConflict() {
      // recorded through the conflict store
    },
  };
}

function replica(): ReplicaStore & { rows: Record<string, Record<string, FieldState>> } {
  const rows: Record<string, Record<string, FieldState>> = {};
  return {
    rows,
    async applyClassA() {
      return undefined;
    },
    async getFieldStates(entityType, entityId) {
      return rows[`${entityType}:${entityId}`] ?? {};
    },
    async putFieldStates(entityType, entityId, states) {
      rows[`${entityType}:${entityId}`] = { ...(rows[`${entityType}:${entityId}`] ?? {}), ...states };
    },
  };
}

const conflicts: ConflictStore = {
  save: async () => undefined,
  findPending: async () => [],
  findById: async () => null,
};

function transport(): SyncTransport & { push: (event: SyncEvent) => void; listeners: () => number } {
  let handlers: ((event: SyncEvent) => void)[] = [];
  return {
    kind: 'lan',
    async send() {
      return undefined;
    },
    receive(handler) {
      handlers.push(handler);
      return () => {
        handlers = handlers.filter((h) => h !== handler);
      };
    },
    async close() {
      handlers = [];
    },
    push(event) {
      for (const handler of handlers) handler(event);
    },
    listeners() {
      return handlers.length;
    },
  };
}

function companyEvent(name: string): SyncEvent {
  return SyncEvent.create({
    eventType: 'CompanyUpdated',
    payload: {
      entityType: 'companies',
      entityId: 'company-1',
      fields: { name: { value: name, hlc: hlc(10, 0, 'server') } },
    },
    hlcTimestamp: hlc(10, 0, 'server'),
    deviceId: 'server',
    companyId: 'company-1',
  });
}

function build(overrides: Partial<Parameters<typeof SyncLoop>[0]> = {}) {
  const stores = { inbox: inbox(), replica: replica(), idempotency: new InMemoryIdempotencyStore() };
  const link = transport();
  const loop = new SyncLoop({
    companyId: 'company-1',
    deviceId: 'till-1',
    transport: link,
    inbox: stores.inbox,
    idempotency: stores.idempotency,
    replica: stores.replica,
    conflicts,
    ...overrides,
  });
  return { loop, link, ...stores };
}

describe('SyncLoop', () => {
  it('applies an event that arrived while it was running, with no restart', async () => {
    const { loop, link, replica: store } = build();
    loop.start();

    link.push(companyEvent('Shop Two'));
    // Arrived and durable, not yet applied.
    expect(store.rows['companies:company-1']).toBeUndefined();

    const result = await loop.syncOnce();
    expect(result.applied).toBe(1);
    expect(store.rows['companies:company-1'].name.value).toBe('Shop Two');
  });

  it('hears nothing before it starts, which is how a change stays on the server', async () => {
    const { loop, link, inbox: store } = build();

    link.push(companyEvent('Shop Two'));
    expect(store.events).toHaveLength(0);
    expect((await loop.syncOnce()).applied).toBe(0);

    loop.start();
    link.push(companyEvent('Shop Two'));
    expect(store.events).toHaveLength(1);
  });

  it('subscribes once, so a screen mounting twice cannot apply twice', () => {
    const { loop, link } = build();
    loop.start();
    loop.start();

    expect(link.listeners()).toBe(1);
    expect(loop.running).toBe(true);
  });

  it('stops hearing when it is stopped', async () => {
    const { loop, link, inbox: store } = build();
    loop.start();
    loop.stop();

    link.push(companyEvent('Shop Two'));
    expect(store.events).toHaveLength(0);
    expect(loop.running).toBe(false);
  });

  it('drains this device own outbox to the relay', async () => {
    const sent: SyncEvent[] = [];
    const outbox: OutboxStore = {
      async append() {
        return undefined;
      },
      async getPending() {
        return [companyEvent('From the till')];
      },
      async markSent() {
        return undefined;
      },
      async markAcknowledged() {
        return undefined;
      },
    };
    const link = transport();
    link.send = async (events) => {
      sent.push(...events);
    };

    const { loop } = build({ outbox, transport: link });
    loop.start();
    await loop.syncOnce();

    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ entityType: 'companies' });
  });

  it('applies a replayed round as a no-op', async () => {
    const { loop, link, replica: store } = build();
    loop.start();
    link.push(companyEvent('Shop Two'));

    expect((await loop.syncOnce()).applied).toBe(1);
    expect((await loop.syncOnce()).applied).toBe(0);
    expect(store.rows['companies:company-1'].name.value).toBe('Shop Two');
  });

  it('reports conflicts to the caller instead of dropping them', async () => {
    const seen: string[] = [];
    const { loop, link } = build({ onConflictDetected: (conflict) => seen.push(conflict.field) });
    loop.start();

    link.push(companyEvent('First'));
    await loop.syncOnce();
    // A concurrent edit of the same field from another node.
    link.push(
      SyncEvent.create({
        eventType: 'CompanyUpdated',
        payload: {
          entityType: 'companies',
          entityId: 'company-1',
          fields: { name: { value: 'Second', hlc: hlc(10, 0, 'other-device') } },
        },
        hlcTimestamp: hlc(10, 0, 'other-device'),
        deviceId: 'other-device',
        companyId: 'company-1',
      }),
    );
    const result = await loop.syncOnce();

    expect(result.conflicts).toBe(1);
    expect(seen).toEqual(['name']);
  });
});
