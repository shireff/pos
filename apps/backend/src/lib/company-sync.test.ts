/**
 * A setting the master panel writes has to arrive at the client's own row.
 *
 * The sync engine is generic: a `SyncEvent` carries `entityType`, `entityId` and
 * a per-field state, and the client's inbox applies it to `db.collection(entityType)`.
 * What was missing is the event: nothing in the product ever produced one for
 * `companies`, so the master panel wrote the tenant's row on the server and the
 * shop's machine kept reading the row it already had.
 *
 * This file is the reproduction and the guard. The master panel's layout save
 * runs against a server database, the sync engine runs over it, and the client's
 * row is asserted to carry what the owner set. Everything between the two ends is
 * the real engine (publisher, outbox, drainer, inbox, replica store); only the
 * two Mongo databases and the process-wide publisher singleton are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import { SyncLoop, InMemoryIdempotencyStore, classifyEvent } from '@packages/application-sync';
import type { ConflictStore } from '@packages/application-sync';
import { MongoInboxRepository, MongoOutboxRepository, MongoReplicaStore } from '@packages/infrastructure-sync';
import { templateFromShippedStandard, type TenantPrintTemplate } from '@packages/domain-printing';
import { MongoPrintTemplateStore } from './print-template-store';
import { changedCompanyFields, publishCompanyUpdate } from './company-sync';

// ─── Two databases: the server's and the shop's ───────────────────────────────

/**
 * A Mongo stand-in with the handful of calls this path makes. It is deliberately
 * dumb: documents are plain objects, queries are equality (plus the few operators
 * used below), and nothing is validated, because the point of the test is what the
 * engine writes, not what Mongo would accept.
 *
 * It is built inside `vi.hoisted` because the module mocks below are hoisted above
 * the imports and have to close over the same two instances.
 */
const memory = vi.hoisted(() => {
  interface MemoryDb {
    rows: Map<string, Record<string, unknown>[]>;
    db: unknown;
  }

  function matches(doc: Record<string, unknown>, query: Record<string, unknown> = {}): boolean {
    return Object.entries(query).every(([key, expected]) => {
      const actual = doc[key];
      if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
        const operators = expected as Record<string, unknown>;
        if ('$in' in operators) return (operators.$in as unknown[]).includes(actual);
        if ('$ne' in operators) return actual !== operators.$ne;
        if ('$exists' in operators) return (actual !== undefined) === operators.$exists;
      }
      return actual === expected;
    });
  }

  function createMemoryDb(): MemoryDb {
    const rows = new Map<string, Record<string, unknown>[]>();

    const table = (name: string): Record<string, unknown>[] => {
      if (!rows.has(name)) rows.set(name, []);
      return rows.get(name) as Record<string, unknown>[];
    };

    const collection = (name: string) => {
      const docs = table(name);
      return {
        findOne: async (query: Record<string, unknown> = {}) => {
          const found = docs.find((doc) => matches(doc, query));
          return found ? { ...found } : null;
        },
        insertOne: async (doc: Record<string, unknown>) => {
          docs.push({ ...doc });
          return { acknowledged: true, insertedId: doc._id };
        },
        updateOne: async (
          query: Record<string, unknown>,
          update: Record<string, unknown>,
          options: { upsert?: boolean } = {},
        ) => {
          const set = (update.$set as Record<string, unknown>) ?? {};
          const target = docs.find((doc) => matches(doc, query));
          if (!target) {
            if (!options.upsert) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
            docs.push({ ...query, ...set });
            return { acknowledged: true, matchedCount: 0, upsertedCount: 1 };
          }
          Object.assign(target, set);
          return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
        },
        countDocuments: async (query: Record<string, unknown> = {}) =>
          docs.filter((doc) => matches(doc, query)).length,
        find: (query: Record<string, unknown> = {}) => {
          const sort = (spec: Record<string, number>) => {
            const [field] = Object.keys(spec);
            const direction = spec[field];
            return {
              toArray: async () =>
                docs
                  .filter((doc) => matches(doc, query))
                  .slice()
                  .sort((a, b) => {
                    const left = a[field] as number | Date | string;
                    const right = b[field] as number | Date | string;
                    if (left === right) return 0;
                    return (left > right ? 1 : -1) * direction;
                  })
                  .map((doc) => ({ ...doc })),
            };
          };
          return {
            toArray: async () => docs.filter((doc) => matches(doc, query)).map((doc) => ({ ...doc })),
            sort,
          };
        },
      };
    };

    return { rows, db: { collection } };
  }

  return { createMemoryDb, server: createMemoryDb(), client: createMemoryDb() };
});

const serverDb = memory.server;
const clientDb = memory.client;
const serverMongo = serverDb.db as Db;
const clientMongo = clientDb.db as Db;

const COMPANY_ID = 'company-1';

vi.mock('./cloud-db', () => ({ getMongoDb: async () => serverMongo }));

/**
 * The route handlers reach the publisher through a process-wide singleton that
 * caches itself on `globalThis`, which no test can reset. The stand-in is the
 * real adapter over the real Mongo outbox, so the payload under test is the one
 * production builds.
 */
vi.mock('./domain-events', async () => {
  const { DomainEventPublisherAdapter } = await import('@packages/application-sync');
  const { EventBus } = await import('@packages/shared-kernel');
  const { MongoOutboxRepository } = await import('@packages/infrastructure-sync');
  return {
    getEventBus: () => new EventBus(),
    getDomainEventPublisher: async () =>
      new DomainEventPublisherAdapter(new EventBus(), new MongoOutboxRepository(serverMongo), 'server'),
  };
});

// ─── The two ends ─────────────────────────────────────────────────────────────

/** The tenant's row, as both ends hold it: the shop's copy predates the edit. */
function companyRow(): Record<string, unknown> {
  return {
    _id: COMPANY_ID,
    name: 'Shop One',
    business_type: 'grocery',
    default_currency: 'EGP',
    default_language: 'ar',
    timezone: 'Africa/Cairo',
    eta_enabled: false,
    sync_version: 1,
  };
}

const conflicts: ConflictStore = {
  save: async () => undefined,
  findPending: async () => [],
  findById: async () => null,
};

/**
 * The shop's machine, running: a live loop with a transport to the relay.
 *
 * Built once per test file rather than per assertion, because the point is that
 * the row changes on a device that was already running — nothing here restarts.
 */
const clientInbox = new MongoInboxRepository(clientMongo);

/**
 * The relay's side of the wire. A push reaches only the devices that are
 * listening, which is exactly the property under test: a device whose loop was
 * never started hears nothing, however busy the relay is.
 */
const relay = (() => {
  let handlers: ((event: unknown) => void)[] = [];
  return {
    transport: {
      kind: 'lan' as const,
      async send() {
        return undefined;
      },
      receive(handler: (event: never) => void) {
        handlers.push(handler as (event: unknown) => void);
        return () => {
          handlers = handlers.filter((h) => h !== (handler as unknown));
        };
      },
      async close() {
        return undefined;
      },
    },
    deliver(events: readonly unknown[]): number {
      for (const event of events) for (const handler of handlers) handler(event);
      return events.length;
    },
  };
})();

const clientLoop = new SyncLoop({
  companyId: COMPANY_ID,
  deviceId: 'till-1',
  transport: relay.transport,
  inbox: clientInbox,
  idempotency: new InMemoryIdempotencyStore(),
  replica: new MongoReplicaStore(clientMongo),
  conflicts,
});

/**
 * What the relay does: carries the server's outbox to the connected device. The
 * device is already listening (the loop subscribed at `start()`), so arrival and
 * apply are two different moments, as they are in the shop.
 */
async function relayPush(): Promise<number> {
  const serverOutbox = new MongoOutboxRepository(serverMongo);
  const pending = await serverOutbox.getPending('server');
  const delivered = relay.deliver(pending);
  for (const event of pending) {
    await serverOutbox.markSent(event.eventId);
    await serverOutbox.markAcknowledged(event.eventId);
  }
  return delivered;
}

/** One sync pass on the running device: the relay carries, the loop applies. */
async function runSync(): Promise<{ applied: number; skipped: number }> {
  await relayPush();
  return clientLoop.syncOnce();
}

/** The tenant row, typed with the string `_id` both ends use. */
type CompanyRow = Record<string, unknown> & { _id: string };

async function clientCompany(): Promise<CompanyRow | null> {
  return clientMongo.collection<CompanyRow>('companies').findOne({ _id: COMPANY_ID });
}

async function serverCompany(): Promise<CompanyRow | null> {
  return serverMongo.collection<CompanyRow>('companies').findOne({ _id: COMPANY_ID });
}

async function outboxEvents(): Promise<Record<string, unknown>[]> {
  return (await serverMongo.collection('sync_outbox').find({}).toArray()) as unknown as Record<
    string,
    unknown
  >[];
}

/** The layout the owner saved, with the closing line rewritten. */
function layoutWithClosingLine(text: string): TenantPrintTemplate {
  const layout = templateFromShippedStandard('invoice-a4');
  return {
    ...layout,
    blocks: layout.blocks.map((block) =>
      block.id === 'footer'
        ? {
            ...block,
            fields: block.fields.map((field) =>
              field.id === 'footer-closing' ? { ...field, text } : field,
            ),
          }
        : block,
    ),
  };
}

function closingLineOf(stored: unknown): string | undefined {
  const record = stored as { template?: TenantPrintTemplate } | undefined;
  return record?.template?.blocks
    .find((block) => block.id === 'footer')
    ?.fields.find((field) => field.id === 'footer-closing')?.text;
}

beforeEach(() => {
  if (!clientLoop.running) clientLoop.start();
  serverDb.rows.clear();
  clientDb.rows.clear();
  serverDb.rows.set('companies', [companyRow()]);
  clientDb.rows.set('companies', [companyRow()]);
});

// ─── The defect ───────────────────────────────────────────────────────────────

describe('a layout saved in the master panel reaches the shop', () => {
  it('leaves the shop on the row it already had until a sync runs', async () => {
    // The premise, stated as an assertion: the server row carries the layout and
    // the shop's copy has none, because nothing has ever told it.
    await new MongoPrintTemplateStore().save({
      companyId: COMPANY_ID,
      template: layoutWithClosingLine('شكراً لزيارتكم'),
      expectedRevision: 0,
    });

    expect((await serverCompany())?.print_template).toBeDefined();
    expect((await clientCompany())?.print_template).toBeUndefined();
  });

  it('carries the saved layout to the client row in one sync round', async () => {
    await new MongoPrintTemplateStore().save({
      companyId: COMPANY_ID,
      template: layoutWithClosingLine('شكراً لزيارتكم'),
      expectedRevision: 0,
    });

    const result = await runSync();
    expect(result.applied).toBe(1);

    const stored = (await clientCompany())?.print_template;
    expect(stored).toBeDefined();
    expect((stored as { revision: number }).revision).toBe(1);
    expect(closingLineOf(stored)).toBe('شكراً لزيارتكم');
  });
});

describe('delivery depends on the device listening', () => {
  it('leaves the row stale on a device whose loop was never started', async () => {
    // The state of the product before this work: the event is published, the relay
    // carries it, and the shop's row does not change, because nothing on the device
    // is subscribed to receive it.
    clientLoop.stop();
    await new MongoPrintTemplateStore().save({
      companyId: COMPANY_ID,
      template: layoutWithClosingLine('شكراً لزيارتكم'),
      expectedRevision: 0,
    });

    expect(await relayPush()).toBe(1);
    await clientLoop.syncOnce();
    expect((await clientCompany())?.print_template).toBeUndefined();

    // Started, the same push lands and the next pass applies it. No restart: the
    // device is the same process, it just listens now.
    clientLoop.start();
    await new MongoPrintTemplateStore().save({
      companyId: COMPANY_ID,
      template: layoutWithClosingLine('أهلاً بكم'),
      expectedRevision: 1,
    });
    expect(await relayPush()).toBe(1);
    expect(await clientLoop.syncOnce()).toMatchObject({ applied: 1 });
    expect(closingLineOf((await clientCompany())?.print_template)).toBe('أهلاً بكم');
  });
});

// ─── The shape that keeps the next setting cheap ──────────────────────────────

describe('the company event the sync engine receives', () => {
  it('names the tenant row and every field with the event clock', async () => {
    await publishCompanyUpdate({
      companyId: COMPANY_ID,
      fields: { name: 'Shop Two', timezone: 'Asia/Riyadh' },
      changedByUserId: 'admin-1',
    });

    const [event] = await outboxEvents();
    expect(event.event_type).toBe('CompanyUpdated');
    expect(event.company_id).toBe(COMPANY_ID);

    const payload = event.payload as {
      entityType: string;
      entityId: string;
      fields: Record<string, { value: unknown; hlc: unknown }>;
    };
    expect(payload.entityType).toBe('companies');
    expect(payload.entityId).toBe(COMPANY_ID);
    expect(payload.fields.name.value).toBe('Shop Two');
    expect(payload.fields.timezone.value).toBe('Asia/Riyadh');
    // One clock for the whole event: the fields were written together, so a merge
    // must not prefer one because of the order they are listed in.
    expect(payload.fields.name.hlc).toEqual(payload.fields.timezone.hlc);
  });

  it('is a field-merged (Class B) change, not an append-only one', async () => {
    await publishCompanyUpdate({ companyId: COMPANY_ID, fields: { name: 'Shop Two' } });
    const [event] = await outboxEvents();
    const { SyncEvent } = await import('@packages/domain-sync');
    const { HybridLogicalClock } = await import('@packages/shared-kernel');

    const reconstituted = SyncEvent.reconstitute(
      {
        eventId: String(event.event_id),
        eventType: String(event.event_type),
        payload: event.payload,
        hlcTimestamp: HybridLogicalClock.parse(String(event.hlc_timestamp)),
        deviceId: String(event.device_id),
        companyId: String(event.company_id),
        occurredAt: (event.created_at as Date).toISOString(),
      },
      'pending',
    );

    // A settings row wants per-field merge: two people changing two different
    // settings must both survive, and only the same field is a conflict.
    expect(classifyEvent(reconstituted)).toBe('B');
  });

  it('publishes nothing when no field changed', async () => {
    const before = await serverCompany();
    const published = await publishCompanyUpdate({
      companyId: COMPANY_ID,
      fields: changedCompanyFields(before, before),
    });

    expect(published).toBe(false);
    expect(await outboxEvents()).toHaveLength(0);
  });
});

// ─── Company settings, and the next field after them ─────────────────────────

describe('a company setting written on the server reaches the shop', () => {
  it('carries the settings fields that changed, and only those', async () => {
    const before = await serverCompany();
    await serverMongo.collection<CompanyRow>('companies').updateOne(
      { _id: COMPANY_ID },
      { $set: { name: 'Shop One (renamed)', timezone: 'Asia/Riyadh' } },
    );
    const after = await serverCompany();

    const changed = changedCompanyFields(before, after);
    expect(Object.keys(changed).sort()).toEqual(['name', 'timezone']);

    await publishCompanyUpdate({ companyId: COMPANY_ID, fields: changed });
    expect(await runSync()).toMatchObject({ applied: 1 });

    const client = await clientCompany();
    expect(client?.name).toBe('Shop One (renamed)');
    expect(client?.timezone).toBe('Asia/Riyadh');
  });

  it('carries a setting the producer has never heard of, with no new plumbing', async () => {
    // The point of the field-level shape: the next setting is a field name, not a
    // new event, a new payload and a new transport.
    await publishCompanyUpdate({
      companyId: COMPANY_ID,
      fields: { invoice_footer_note: 'أسعارنا تشمل الضريبة' },
    });

    expect(await runSync()).toMatchObject({ applied: 1 });
    expect((await clientCompany())?.invoice_footer_note).toBe('أسعارنا تشمل الضريبة');
  });

  it('carries a reset of the layout too, so the shop stops printing it', async () => {
    const store = new MongoPrintTemplateStore();
    await store.save({
      companyId: COMPANY_ID,
      template: layoutWithClosingLine('شكراً لزيارتكم'),
      expectedRevision: 0,
    });
    await runSync();
    expect(closingLineOf((await clientCompany())?.print_template)).toBe('شكراً لزيارتكم');

    await store.reset({ companyId: COMPANY_ID, expectedRevision: 1 });
    expect(await runSync()).toMatchObject({ applied: 1 });

    const stored = (await clientCompany())?.print_template as
      | { template: TenantPrintTemplate | null; revision: number }
      | undefined;
    expect(stored?.template).toBeNull();
    expect(stored?.revision).toBe(2);
  });

  it('applies a replayed round as a no-op', async () => {
    await new MongoPrintTemplateStore().save({
      companyId: COMPANY_ID,
      template: layoutWithClosingLine('شكراً لزيارتكم'),
      expectedRevision: 0,
    });

    expect(await runSync()).toMatchObject({ applied: 1 });
    expect(await runSync()).toMatchObject({ applied: 0 });
    expect((await clientCompany())?.print_template).toBeDefined();
  });
});
