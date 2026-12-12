import { describe, it, expect, vi } from 'vitest';
import {
  ScheduledDeliveryService,
  type ReportDeliveryEmail,
  type ReportInAppDelivery,
  type ReportSubscription,
} from './scheduled-delivery.service';

function makeSubscription(overrides: Partial<ReportSubscription> = {}): ReportSubscription {
  return {
    id: 'sub-1',
    userId: 'user-1',
    companyId: 'company-1',
    reportType: 'daily_sales_summary',
    frequency: 'daily',
    channel: 'email',
    lastSentAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const NOW = new Date('2026-12-12T06:00:00.000Z');

describe('ScheduledDeliveryService', () => {
  it('sends a due email report through the configured transport', async () => {
    const sent: ReportDeliveryEmail[] = [];
    const service = new ScheduledDeliveryService({
      emailTransport: {
        send: async (message) => {
          sent.push(message);
        },
      },
      now: () => NOW,
    });

    const result = await service.execute({
      subscription: makeSubscription({ recipientEmail: 'owner@shop.local' }),
    });

    expect(result.success).toBe(true);
    expect(result.errorCode).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('owner@shop.local');
    expect(sent[0].subject).toContain('daily_sales_summary');
    expect(sent[0].body).toContain('company-1');
  });

  it('adds the unsubscribe link when a base URL is configured', async () => {
    const sent: ReportDeliveryEmail[] = [];
    const service = new ScheduledDeliveryService({
      emailTransport: { send: async (message) => void sent.push(message) },
      unsubscribeBaseUrl: 'https://shop.local/unsubscribe',
      now: () => NOW,
    });

    await service.execute({ subscription: makeSubscription({ recipientEmail: 'owner@shop.local' }) });

    expect(sent[0].unsubscribeUrl).toBe('https://shop.local/unsubscribe?userId=user-1');
    expect(sent[0].body).toContain('Unsubscribe:');
  });

  it('resolves the recipient through the resolver when the subscription has no address', async () => {
    const sent: ReportDeliveryEmail[] = [];
    const service = new ScheduledDeliveryService({
      emailTransport: { send: async (message) => void sent.push(message) },
      resolveRecipientEmail: async () => 'owner@shop.local',
      now: () => NOW,
    });

    const result = await service.execute({ subscription: makeSubscription() });

    expect(result.success).toBe(true);
    expect(sent[0].to).toBe('owner@shop.local');
  });

  it('reports that email is not configured instead of pretending to deliver', async () => {
    const service = new ScheduledDeliveryService({ now: () => NOW });

    const result = await service.execute({
      subscription: makeSubscription({ recipientEmail: 'owner@shop.local' }),
    });

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('EMAIL_TRANSPORT_NOT_CONFIGURED');
    expect(result.error).toContain('SMTP_HOST');
  });

  it('reports an unknown recipient instead of sending nowhere', async () => {
    const service = new ScheduledDeliveryService({
      emailTransport: { send: vi.fn() },
      now: () => NOW,
    });

    const result = await service.execute({ subscription: makeSubscription() });

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('EMAIL_RECIPIENT_UNKNOWN');
  });

  it('surfaces a transport failure', async () => {
    const service = new ScheduledDeliveryService({
      emailTransport: {
        send: async () => {
          throw new Error('connection refused');
        },
      },
      now: () => NOW,
    });

    const result = await service.execute({
      subscription: makeSubscription({ recipientEmail: 'owner@shop.local' }),
    });

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('DELIVERY_FAILED');
    expect(result.error).toBe('connection refused');
  });

  it('records an in-app delivery when a sink is configured', async () => {
    const saved: ReportInAppDelivery[] = [];
    const service = new ScheduledDeliveryService({
      inAppSink: { save: async (delivery) => void saved.push(delivery) },
      now: () => NOW,
    });

    const result = await service.execute({
      subscription: makeSubscription({ channel: 'in-app' }),
    });

    expect(result.success).toBe(true);
    expect(saved).toHaveLength(1);
    expect(saved[0].reportType).toBe('daily_sales_summary');
  });

  it('reports a missing in-app sink', async () => {
    const service = new ScheduledDeliveryService({ now: () => NOW });

    const result = await service.execute({
      subscription: makeSubscription({ channel: 'in-app' }),
    });

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('IN_APP_SINK_NOT_CONFIGURED');
  });

  it('does nothing when the report is not due yet', async () => {
    const send = vi.fn();
    const service = new ScheduledDeliveryService({
      emailTransport: { send },
      now: () => NOW,
    });

    const result = await service.execute({
      subscription: makeSubscription({
        recipientEmail: 'owner@shop.local',
        lastSentAt: '2026-12-12T01:00:00.000Z',
      }),
    });

    expect(result.success).toBe(false);
    expect(result.errorCode).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });
});
