export interface AcceptRecommendationCommand {
  companyId: string;
  recommendationId: string;
  userId: string;
  modifiedValue?: string;
}

export interface AcceptRecommendationResult {
  success: boolean;
  appliedCommand?: string;
}
