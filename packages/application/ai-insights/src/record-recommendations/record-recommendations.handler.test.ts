import { describe, it, expect } from 'vitest';
import { AIRecommendation } from '@packages/domain-ai-insights';
import type { DomainEventBase } from '@packages/shared-kernel';
import type { DomainEventPublisher } from '@packages/application-sync';
import { RecordRecommendationsHandler } from './record-recommendations.handler';
import type { AIRecommendationRepository } from '../ports/recommendation-repository';

function generated(companyId = 'c1', insightType: 'dead_product' | 'price_change' = 'dead_product') {
  return AIRecommendation.create({
    companyId,
    insightType,
    payload: JSON.stringify({ productId: 'p1' }),
    narrativeText: 'Stop restocking this product',
    source: 'local',
    generatedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
  });
}

function repository(): AIRecommendationRepository & { saved: string[] } {
  const saved: string[] = [];
  return {
    saved,
    async findById() {
      return null;
    },
    async save(recommendation: AIRecommendation) {
      saved.push(recommendation.id);
    },
  };
}

function recordingPublisher(): DomainEventPublisher & { published: string[] } {
  const published: string[] = [];
  return {
    published,
    async publish(events: readonly DomainEventBase[]) {
      for (const event of events) published.push(event.constructor.name);
    },
  };
}

describe('RecordRecommendationsHandler', () => {
  it('saves every recommendation and returns their ids', async () => {
    const repo = repository();
    const handler = new RecordRecommendationsHandler(repo);
    const first = generated();
    const second = generated('c1', 'price_change');

    const result = await handler.execute({
      companyId: 'c1',
      recommendations: [first, second],
    });

    expect(repo.saved).toEqual([first.id, second.id]);
    expect(result.recordedIds).toEqual([first.id, second.id]);
  });

  it('publishes AIRecommendationGenerated once per recommendation', async () => {
    const publisher = recordingPublisher();
    const handler = new RecordRecommendationsHandler(repository(), publisher);

    await handler.execute({
      companyId: 'c1',
      recommendations: [generated(), generated('c1', 'price_change')],
    });

    expect(publisher.published).toEqual([
      'AIRecommendationGenerated',
      'AIRecommendationGenerated',
    ]);
  });

  it('publishes the event after the save, not before', async () => {
    const order: string[] = [];
    const repo: AIRecommendationRepository = {
      async findById() {
        return null;
      },
      async save(recommendation: AIRecommendation) {
        order.push(`save:${recommendation.id}`);
      },
    };
    const publisher: DomainEventPublisher = {
      async publish(events: readonly DomainEventBase[]) {
        order.push(`publish:${events[0].aggregateId}`);
      },
    };
    const recommendation = generated();
    const handler = new RecordRecommendationsHandler(repo, publisher);

    await handler.execute({ companyId: 'c1', recommendations: [recommendation] });

    expect(order).toEqual([`save:${recommendation.id}`, `publish:${recommendation.id}`]);
  });

  it('refuses a batch that mixes companies before writing anything', async () => {
    const repo = repository();
    const publisher = recordingPublisher();
    const handler = new RecordRecommendationsHandler(repo, publisher);

    await expect(
      handler.execute({
        companyId: 'c1',
        recommendations: [generated(), generated('other-company')],
      }),
    ).rejects.toThrow('belongs to company "other-company"');

    expect(repo.saved).toEqual([]);
    expect(publisher.published).toEqual([]);
  });

  it('still saves when no publisher is wired', async () => {
    const repo = repository();
    const handler = new RecordRecommendationsHandler(repo);

    const result = await handler.execute({ companyId: 'c1', recommendations: [generated()] });

    expect(result.recordedIds).toHaveLength(1);
    expect(repo.saved).toHaveLength(1);
  });
});
