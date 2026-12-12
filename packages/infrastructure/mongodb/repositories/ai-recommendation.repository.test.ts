import { describe, it, expect } from 'vitest';
import { AIRecommendation } from '@packages/domain-ai-insights';
import {
  fromDocument,
  toDocument,
  type AIRecommendationDocument,
} from './ai-recommendation.repository';

function recommendation(): AIRecommendation {
  return AIRecommendation.reconstitute({
    id: 'rec-1',
    companyId: 'c1',
    insightType: 'dead_product',
    state: 'presented',
    payload: JSON.stringify({ productId: 'p1' }),
    narrativeText: 'Stop restocking this product',
    source: 'local',
    generatedAt: '2026-01-01T00:00:00.000Z',
    presentedAt: '2026-01-02T00:00:00.000Z',
    resolvedAt: null,
    expiresAt: '2027-01-01T00:00:00.000Z',
  });
}

describe('AI recommendation document mapping', () => {
  it('round-trips the aggregate through its stored shape', () => {
    const original = recommendation();
    const now = new Date('2026-02-01T00:00:00.000Z');

    const document = toDocument(original, now);
    const restored = fromDocument(document);

    expect(restored.id).toBe(original.id);
    expect(restored.companyId).toBe(original.companyId);
    expect(restored.insightType).toBe(original.insightType);
    expect(restored.state).toBe(original.state);
    expect(restored.payload).toBe(original.payload);
    expect(restored.narrativeText).toBe(original.narrativeText);
    expect(restored.source).toBe(original.source);
    expect(restored.generatedAt).toBe(original.generatedAt);
    expect(restored.presentedAt).toBe(original.presentedAt);
    expect(restored.resolvedAt).toBe(original.resolvedAt);
    expect(restored.expiresAt).toBe(original.expiresAt);
  });

  it('uses snake_case columns and a string _id', () => {
    const document = toDocument(recommendation(), new Date('2026-02-01T00:00:00.000Z'));

    expect(document._id).toBe('rec-1');
    expect(document.company_id).toBe('c1');
    expect(document.insight_type).toBe('dead_product');
    expect(document.narrative_text).toBe('Stop restocking this product');
    expect(document.presented_at).toBe('2026-01-02T00:00:00.000Z');
    expect(document.resolved_at).toBeNull();
    expect(document.created_at).toBeInstanceOf(Date);
  });

  it('keeps null lifecycle timestamps null rather than inventing them', () => {
    const generated = AIRecommendation.reconstitute({
      ...recommendation(),
      state: 'generated',
      presentedAt: null,
      resolvedAt: null,
    });

    const document: AIRecommendationDocument = toDocument(generated, new Date());
    const restored = fromDocument(document);

    expect(document.presented_at).toBeNull();
    expect(restored.presentedAt).toBeNull();
    expect(restored.state).toBe('generated');
  });
});
