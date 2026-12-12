export interface AcceptRecommendationCommand {
  companyId: string;
  recommendationId: string;
  userId: string;
  modifiedValue?: string;
}

export interface AcceptRecommendationResult {
  success: boolean;
  appliedCommand?: string;
  /** Why the acceptance was refused, when it was. Never set on success. */
  reason?: string;
}
