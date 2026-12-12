import { describe, it, expect } from 'vitest';
import { AIRecommendation } from '@packages/domain-ai-insights';
import type { DomainEventBase } from '@packages/shared-kernel';
import type { DomainEventPublisher } from '@packages/application-sync';
import { AcceptRecommendationHandler } from './accept-recommendation.handler';
import type { AIRecommendationRepository } from '../ports/recommendation-repository';
import { RecommendationNotFoundError } from '../ports/recommendation-repository';

const EXPIRES_AT = '2027-01-01T00:00:00.000Z';

function recommendation(state: 'generated' | 'presented' | 'accepted'): AIRecommendation {
  return AIRecommendation.reconstitute({
    id: 'rec-1',
    companyId: 'c1',
    insightType: 'price_change',
    state,
    payload: JSON.stringify({ productId: 'p1', newPricePiasters: 12000 }),
    narrativeText: 'Raise the price of Coffee by 20%',
    source: 'local',
    generatedAt: '2026-01-01T00:00:00.000Z',
    presentedAt: state === 'generated' ? null : '2026-01-02T00:00:00.000Z',
    resolvedAt: state === 'accepted' ? '2026-01-03T00:00:00.000Z' : null,
    expiresAt: EXPIRES_AT,
  });
}

function repository(seed: AIRecommendation[] = []): AIRecommendationRepository & {
  saved: AIRecommendation[];
} {
  const all = [...seed];
  const saved: AIRecommendation[] = [];
  return {
    saved,
    async findById(companyId: string, recommendationId: string) {
      return all.find((r) => r.id === recommendationId && r.companyId === companyId) ?? null;
    },
    async save(rec: AIRecommendation) {
      saved.push(rec);
      const index = all.findIndex((r) => r.id === rec.id);
      if (index >= 0) all[index] = rec;
      else all.push(rec);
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

describe('AcceptRecommendationHandler', () => {
  it('loads the stored recommendation and accepts it', async () => {
    const rec = recommendation('presented');
    const repo = repository([rec]);
    const handler = new AcceptRecommendationHandler(repo);

    const result = await handler.execute({
      companyId: 'c1',
      recommendationId: 'rec-1',
      userId: 'u1',
    });

    expect(result.success).toBe(true);
    expect(rec.state).toBe('accepted');
    expect(repo.saved).toHaveLength(1);
  });

  it('throws when the recommendation does not exist', async () => {
    const handler = new AcceptRecommendationHandler(repository());

    await expect(
      handler.execute({ companyId: 'c1', recommendationId: 'missing', userId: 'u1' }),
    ).rejects.toBeInstanceOf(RecommendationNotFoundError);
  });

  it('refuses a recommendation that was never presented (BR-AI-001)', async () => {
    const rec = recommendation('generated');
    const repo = repository([rec]);
    const handler = new AcceptRecommendationHandler(repo);

    const result = await handler.execute({
      companyId: 'c1',
      recommendationId: 'rec-1',
      userId: 'u1',
    });

    expect(result.success).toBe(false);
    expect(result.reason).toContain('presented');
    expect(rec.state).toBe('generated');
    expect(repo.saved).toHaveLength(0);
  });

  it('refuses a recommendation that was already accepted', async () => {
    const rec = recommendation('accepted');
    const handler = new AcceptRecommendationHandler(repository([rec]));

    const result = await handler.execute({
      companyId: 'c1',
      recommendationId: 'rec-1',
      userId: 'u1',
    });

    expect(result.success).toBe(false);
    expect(result.reason).toContain('accepted');
  });

  it('does not accept a recommendation belonging to another company', async () => {
    const handler = new AcceptRecommendationHandler(repository([recommendation('presented')]));

    await expect(
      handler.execute({ companyId: 'other-company', recommendationId: 'rec-1', userId: 'u1' }),
    ).rejects.toBeInstanceOf(RecommendationNotFoundError);
  });

  it('publishes AIInsightFeedbackSubmitted only when the acceptance succeeded', async () => {
    const publisher = recordingPublisher();
    const presented = recommendation('presented');
    const handler = new AcceptRecommendationHandler(repository([presented]), publisher);

    await handler.execute({ companyId: 'c1', recommendationId: 'rec-1', userId: 'u1' });
    expect(publisher.published).toEqual(['AIInsightFeedbackSubmitted']);

    const refused = recordingPublisher();
    const generated = recommendation('generated');
    const refusing = new AcceptRecommendationHandler(repository([generated]), refused);

    await refusing.execute({ companyId: 'c1', recommendationId: 'rec-1', userId: 'u1' });
    expect(refused.published).toEqual([]);
  });
});
