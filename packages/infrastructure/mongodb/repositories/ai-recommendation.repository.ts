import { AIRecommendation } from '@packages/domain-ai-insights';
import type {
  AIInsightType,
  AIProviderSource,
  AIRecommendationState,
} from '@packages/domain-ai-insights';
import type { AIRecommendationRepository } from '@packages/application-ai-insights';
import { getMongoDb } from '../src/mongo-connection';

export const AI_RECOMMENDATIONS_COLLECTION = 'ai_recommendations';

/**
 * Stored shape of a recommendation.
 *
 * Typed rather than `any`: the collection is new, so there is no legacy to stay
 * compatible with, and a typed document is what makes the mapper below testable
 * without a database.
 */
export interface AIRecommendationDocument {
  _id: string;
  company_id: string;
  insight_type: AIInsightType;
  state: AIRecommendationState;
  payload: string;
  narrative_text: string;
  source: AIProviderSource;
  generated_at: string;
  presented_at: string | null;
  resolved_at: string | null;
  expires_at: string;
  updated_at: Date;
  created_at: Date;
}

/** Maps the aggregate onto its document. Exported so the round trip is testable. */
export function toDocument(
  recommendation: AIRecommendation,
  now: Date = new Date(),
): AIRecommendationDocument {
  return {
    _id: recommendation.id,
    company_id: recommendation.companyId,
    insight_type: recommendation.insightType,
    state: recommendation.state,
    payload: recommendation.payload,
    narrative_text: recommendation.narrativeText,
    source: recommendation.source,
    generated_at: recommendation.generatedAt,
    presented_at: recommendation.presentedAt,
    resolved_at: recommendation.resolvedAt,
    expires_at: recommendation.expiresAt,
    updated_at: now,
    created_at: now,
  };
}

/** Rebuilds the aggregate from its document. Exported so the round trip is testable. */
export function fromDocument(doc: AIRecommendationDocument): AIRecommendation {
  return AIRecommendation.reconstitute({
    id: doc._id,
    companyId: doc.company_id,
    insightType: doc.insight_type,
    state: doc.state,
    payload: doc.payload,
    narrativeText: doc.narrative_text,
    source: doc.source,
    generatedAt: doc.generated_at,
    presentedAt: doc.presented_at,
    resolvedAt: doc.resolved_at,
    expiresAt: doc.expires_at,
  });
}

/**
 * MongoAIRecommendationRepository persists the AI recommendation aggregate.
 *
 * Every read is company-scoped, which is what lets the accept handler treat
 * "belongs to another tenant" and "does not exist" as the same answer.
 */
export class MongoAIRecommendationRepository implements AIRecommendationRepository {
  public async findById(
    companyId: string,
    recommendationId: string,
  ): Promise<AIRecommendation | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<AIRecommendationDocument>(AI_RECOMMENDATIONS_COLLECTION)
      .findOne({ _id: recommendationId, company_id: companyId });
    return doc ? fromDocument(doc) : null;
  }

  public async save(recommendation: AIRecommendation): Promise<void> {
    const db = await getMongoDb();
    const document = toDocument(recommendation);

    // created_at is set once on insert and never moved afterwards, so it is kept
    // out of the $set. Deleting it from a copy keeps the mapper the single place
    // that knows the document shape.
    const mutable: Partial<AIRecommendationDocument> = { ...document };
    delete mutable.created_at;

    await db.collection<AIRecommendationDocument>(AI_RECOMMENDATIONS_COLLECTION).updateOne(
      { _id: document._id },
      { $set: mutable, $setOnInsert: { created_at: document.created_at } },
      { upsert: true },
    );
  }
}
