import type { AIRecommendation } from '@packages/domain-ai-insights';

export interface RecordRecommendationsCommand {
  companyId: string;
  recommendations: readonly AIRecommendation[];
}

export interface RecordRecommendationsResult {
  recordedIds: string[];
}
