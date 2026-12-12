import type { AcceptRecommendationCommand, AcceptRecommendationResult } from './accept-recommendation.command';
import { AdvisoryOnlyGuard } from '@packages/domain-ai-insights';
import { AIRecommendation } from '@packages/domain-ai-insights';
import { AIInsightFeedback } from '@packages/domain-ai-insights';
import { AIInsightFeedbackSubmitted } from '@packages/domain-ai-insights';
import type { DomainEventPublisher } from '@packages/application-sync';

export class AcceptRecommendationHandler {
  public constructor(
    private readonly eventPublisher: DomainEventPublisher | null = null,
  ) {}

  public async execute(command: AcceptRecommendationCommand): Promise<AcceptRecommendationResult> {
    const recommendation = AIRecommendation.reconstitute({
      id: command.recommendationId,
      companyId: command.companyId,
      insightType: 'price_change',
      state: 'presented',
      payload: '',
      narrativeText: '',
      source: 'local',
      generatedAt: '',
      presentedAt: new Date().toISOString(),
      resolvedAt: null,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const validation = AdvisoryOnlyGuard.validateAcceptance(recommendation);
    if (validation.isFail()) {
      return { success: false };
    }

    // The acceptance is a recorded decision, so it is published rather than
    // discarded: AIInsightFeedbackSubmitted is the event Event_Catalog.md
    // names for it, and acceptance-rate tracking subscribes to it.
    if (this.eventPublisher) {
      const feedback = AIInsightFeedback.record({
        insightId: command.recommendationId,
        accepted: true,
        actingUserId: command.userId,
      });
      await this.eventPublisher.publish(
        [
          new AIInsightFeedbackSubmitted({
            feedbackId: feedback.id,
            insightId: feedback.insightId,
            accepted: feedback.accepted,
            actingUserId: feedback.actingUserId,
          }),
        ],
        command.companyId,
      );
    }

    return {
      success: true,
      appliedCommand: `apply_recommendation_${command.recommendationId}`,
    };
  }
}
