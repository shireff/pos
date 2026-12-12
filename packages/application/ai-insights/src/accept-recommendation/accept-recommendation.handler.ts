import type { AcceptRecommendationCommand, AcceptRecommendationResult } from './accept-recommendation.command';
import { AdvisoryOnlyGuard } from '@packages/domain-ai-insights';
import { AIInsightFeedback } from '@packages/domain-ai-insights';
import { AIInsightFeedbackSubmitted } from '@packages/domain-ai-insights';
import type { DomainEventPublisher } from '@packages/application-sync';
import type { AIRecommendationRepository } from '../ports/recommendation-repository';
import { RecommendationNotFoundError } from '../ports/recommendation-repository';

/**
 * AcceptRecommendationHandler records a human accepting an AI recommendation.
 *
 * The advisory-only rule (BR-AI-001) is enforced against the stored aggregate,
 * not against a locally built one: the recommendation is loaded, its real state
 * is checked by AdvisoryOnlyGuard, and the aggregate's own accept() refuses
 * anything that has not been presented. A recommendation that does not exist
 * throws rather than returning success.
 *
 * Accepting records the decision. It does not apply the change the recommendation
 * proposed: that is a separate downstream command, which is the whole point of
 * the advisory-only contract.
 */
export class AcceptRecommendationHandler {
  public constructor(
    private readonly recommendations: AIRecommendationRepository,
    private readonly eventPublisher: DomainEventPublisher | null = null,
  ) {}

  public async execute(command: AcceptRecommendationCommand): Promise<AcceptRecommendationResult> {
    const recommendation = await this.recommendations.findById(
      command.companyId,
      command.recommendationId,
    );

    if (!recommendation) {
      throw new RecommendationNotFoundError(command.recommendationId);
    }

    const validation = AdvisoryOnlyGuard.validateAcceptance(recommendation);
    if (validation.isFail()) {
      return { success: false, reason: validation.getError() };
    }

    recommendation.accept();
    await this.recommendations.save(recommendation);

    // The acceptance is a recorded decision, so it is published rather than
    // discarded: AIInsightFeedbackSubmitted is the event Event_Catalog.md names
    // for it, and acceptance-rate tracking subscribes to it.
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
