import { EventBus } from '@packages/shared-kernel';
import { DomainEventPublisherAdapter } from '@packages/application-sync';
import type { DomainEventPublisher } from '@packages/application-sync';
import { MongoOutboxRepository } from '@packages/infrastructure-sync';
import { getMongoDb } from './cloud-db';

/**
 * The composition root for route handlers.
 *
 * Next route handlers are module-level functions with no constructor, so there is
 * nowhere to inject dependencies into them. Everything below is therefore built
 * once per process and cached on globalThis, the same way cloud-db.ts caches the
 * Mongo connection, because Next's dev server discards module state on hot reload
 * and a fresh EventBus per request would have no subscribers.
 *
 * EXECUTION_RULES §4 forbids service locators, and this is the one place the rule
 * cannot be met literally: a route handler has no seam to inject through. The
 * mitigation is that the wiring lives here and nowhere else, handlers still take
 * their dependencies as constructor arguments, and nothing inside the application
 * or domain layers reaches for this.
 */
const globalForEvents = globalThis as unknown as {
  __eventBus?: EventBus;
  __domainEventPublisher?: Promise<DomainEventPublisher>;
};

/** The process-wide in-process bus that projection and notification workers subscribe to. */
export function getEventBus(): EventBus {
  globalForEvents.__eventBus ??= new EventBus();
  return globalForEvents.__eventBus;
}

/**
 * The publisher every route handler uses. Device identity comes from the
 * environment because a route handler is not a device; the HLC starts from the
 * current clock and advances per event inside the publisher.
 */
export async function getDomainEventPublisher(): Promise<DomainEventPublisher> {
  globalForEvents.__domainEventPublisher ??= (async () => {
    const db = await getMongoDb();
    return new DomainEventPublisherAdapter(
      getEventBus(),
      new MongoOutboxRepository(db),
      process.env.DEVICE_ID?.trim() || 'server',
    );
  })();

  try {
    return await globalForEvents.__domainEventPublisher;
  } catch (error) {
    // Do not cache a failed wiring: the next request should retry rather than be
    // permanently broken by one bad connection.
    globalForEvents.__domainEventPublisher = undefined;
    throw error;
  }
}
