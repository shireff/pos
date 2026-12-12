import { describe, it, expect, vi } from 'vitest';
import { DomainEventBase, EventBus } from '@packages/shared-kernel';
import type { SyncEvent } from '@packages/domain-sync';
import {
  DomainEventPublisherAdapter,
  NoopDomainEventPublisher,
} from './domain-event-publisher';
import type { OutboxStore } from './ports/engine.ports';

class WidgetCreated extends DomainEventBase {
  public readonly name: string;

  public constructor(aggregateId: string, name: string) {
    super(aggregateId, 'Widget');
    this.name = name;
  }
}

function recordingOutbox(events: SyncEvent[] = []): OutboxStore {
  return {
    async append(event: SyncEvent) {
      events.push(event);
    },
    async getPending() {
      return events;
    },
    async markSent() {
      // not exercised here
    },
    async markAcknowledged() {
      // not exercised here
    },
  };
}

describe('DomainEventPublisherAdapter', () => {
  it('appends every event to the outbox under its own event name', async () => {
    const events: SyncEvent[] = [];
    const publisher = new DomainEventPublisherAdapter(
      new EventBus(),
      recordingOutbox(events),
      'device-1',
    );

    const widget = new WidgetCreated('w-1', 'first');
    await publisher.publish([widget], 'company-1');

    expect(events).toHaveLength(1);
    expect(events[0].eventType).toBe('WidgetCreated');
    expect(events[0].companyId).toBe('company-1');
    expect(events[0].deviceId).toBe('device-1');
    expect(events[0].status).toBe('pending');
    expect(events[0].payload).toMatchObject({
      eventId: widget.eventId,
      aggregateId: 'w-1',
      aggregateType: 'Widget',
    });
  });

  it('delivers the same event to in-process subscribers', async () => {
    const bus = new EventBus();
    const seen: string[] = [];
    bus.subscribe<WidgetCreated>('WidgetCreated', (e) => {
      seen.push(e.name);
    });

    const publisher = new DomainEventPublisherAdapter(
      bus,
      recordingOutbox(),
      'device-1',
    );
    await publisher.publish([new WidgetCreated('w-1', 'first')], 'company-1');

    expect(seen).toEqual(['first']);
  });

  it('advances the clock per event so ordering is stable', async () => {
    const events: SyncEvent[] = [];
    const publisher = new DomainEventPublisherAdapter(
      new EventBus(),
      recordingOutbox(events),
      'device-1',
    );

    await publisher.publish([new WidgetCreated('w-1', 'a'), new WidgetCreated('w-2', 'b')], 'company-1');

    expect(events).toHaveLength(2);
    const first = events[0].hlcTimestamp;
    const second = events[1].hlcTimestamp;
    expect(second.logical).toBe(first.logical + 1);
    expect(second.nodeId).toBe('device-1');
  });

  it('does not reach the bus when the outbox write fails', async () => {
    const bus = new EventBus();
    const handler = vi.fn();
    bus.subscribe('WidgetCreated', handler);

    const failing: OutboxStore = {
      async append() {
        throw new Error('outbox unavailable');
      },
      async getPending() {
        return [];
      },
      async markSent() {
        // not exercised here
      },
      async markAcknowledged() {
        // not exercised here
      },
    };

    const publisher = new DomainEventPublisherAdapter(bus, failing, 'device-1');
    await expect(
      publisher.publish([new WidgetCreated('w-1', 'first')], 'company-1'),
    ).rejects.toThrow('outbox unavailable');
    expect(handler).not.toHaveBeenCalled();
  });

  it('publishes nothing when a context is not wired yet', async () => {
    const bus = new EventBus();
    const handler = vi.fn();
    bus.subscribe('*', handler);

    await new NoopDomainEventPublisher().publish([new WidgetCreated('w-1', 'first')], 'company-1');

    expect(handler).not.toHaveBeenCalled();
  });
});
