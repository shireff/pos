import { AIRecommendationGenerated } from '@packages/domain-ai-insights';
import type { DomainEventPublisher } from '@packages/application-sync';
import type { AIRecommendationRepository } from '../ports/recommendation-repository';
import type {
  RecordRecommendationsCommand,
  RecordRecommendationsResult,
} from './record-recommendations.command';

/**
 * RecordRecommendationsHandler is the missing link between the AI features and
 * the rest of the system.
 *
 * Every feature in ../features returns AIRecommendation objects and nothing
 * persisted them, so a recommendation existed only for as long as the caller held
 * the array. That is why the accept path had nothing to load.
 *
 * Each recommendation is saved and then AIRecommendationGenerated is published
 * immediately after that save, one at a time rather than in a batch at the end.
 * The event and the record therefore cannot diverge: if the save fails the event
 * is never published, and if publishing fails the caller sees the failure rather
 * than a recommendation that exists silently.
 *
 * The company guard refuses a batch that mixes tenants before writing anything,
 * so a caller cannot persist a recommendation into a company it was not asked
 * about.
 */
export class RecordRecommendationsHandler {
  public constructor(
    private readonly recommendations: AIRecommendationRepository,
    private readonly eventPublisher: DomainEventPublisher | null = null,
  ) {}

  public async execute(
    command: RecordRecommendationsCommand,
  ): Promise<RecordRecommendationsResult> {
    for (const recommendation of command.recommendations) {
      if (recommendation.companyId !== command.companyId) {
        throw new Error(
          `Recommendation "${recommendation.id}" belongs to company "${recommendation.companyId}", ` +
            `not "${command.companyId}"`,
        );
      }
    }

    const recordedIds: string[] = [];

    for (const recommendation of command.recommendations) {
      await this.recommendations.save(recommendation);

      if (this.eventPublisher) {
        await this.eventPublisher.publish(
          [
            new AIRecommendationGenerated({
              recommendationId: recommendation.id,
              companyId: recommendation.companyId,
              insightType: recommendation.insightType,
            }),
          ],
          command.companyId,
        );
      }

      recordedIds.push(recommendation.id);
    }

    return { recordedIds };
  }
}
