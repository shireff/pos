import type { AIRecommendation } from '@packages/domain-ai-insights';

/**
 * AIRecommendationRepository is the port for the AI recommendation aggregate.
 *
 * It did not exist, which is why AcceptRecommendationHandler used to fabricate a
 * recommendation from constants instead of reading one: there was nothing to read
 * from. Every lookup is company-scoped, so a recommendation belonging to another
 * tenant is indistinguishable from one that does not exist.
 */
export interface AIRecommendationRepository {
  findById(companyId: string, recommendationId: string): Promise<AIRecommendation | null>;
  save(recommendation: AIRecommendation): Promise<void>;
}

/**
 * Thrown when an acceptance names a recommendation that does not exist for the
 * company. A caller that gets this is asking about something it cannot see.
 */
export class RecommendationNotFoundError extends Error {
  public readonly recommendationId: string;

  public constructor(recommendationId: string) {
    super(`AI recommendation "${recommendationId}" not found`);
    this.name = 'RecommendationNotFoundError';
    this.recommendationId = recommendationId;
  }
}
