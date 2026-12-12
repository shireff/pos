import { useState } from 'react';
import { InsightCard, type InsightCardProps } from './InsightCard';

export type InsightFeedbackAction = 'accept' | 'reject' | 'modify';

export interface RecommendationsPanelProps {
  insights: InsightCardProps[];
  /**
   * Records a human accepting a recommendation. Must go to the recommendation
   * accept endpoint, which loads the stored recommendation and enforces the
   * advisory-only state machine; the feedback endpoint only records the opinion.
   * Injected rather than imported so this package never reaches into a shell's
   * API client.
   */
  onAccept: (recommendationId: string) => Promise<void> | void;
  /** Reject and modify still go to the feedback endpoint. */
  onFeedback?: (
    insightId: string,
    action: Exclude<InsightFeedbackAction, 'accept'>,
    modifiedValue?: string,
  ) => Promise<void> | void;
  loading?: boolean;
  /**
   * Translated empty-state text. Passed in rather than looked up here: this
   * package has no dictionary entries for the recommendations surface yet, and
   * inventing an English default would put an untranslated string in the UI.
   */
  emptyMessage?: string;
  onError?: (error: unknown) => void;
}

/**
 * RecommendationsPanel is the shared AI recommendations surface.
 *
 * It lives here, not in a shell, because desktop, mobile and web have to render
 * the same screen. The shells own their API client and pass it in through
 * onAccept and onFeedback; this component owns the layout and the rule about
 * which endpoint an action belongs to.
 *
 * An accepted recommendation is removed from the list locally: acceptance
 * resolves it, so leaving it visible would invite a second accept that the server
 * would then refuse.
 */
export function RecommendationsPanel({
  insights,
  onAccept,
  onFeedback,
  loading = false,
  emptyMessage,
  onError,
}: RecommendationsPanelProps): React.ReactElement {
  const [resolved, setResolved] = useState<string[]>([]);

  const visible = insights.filter((insight) => !resolved.includes(insight.id));

  const handleFeedback = async (
    insightId: string,
    action: InsightFeedbackAction,
    modifiedValue?: string,
  ): Promise<void> => {
    try {
      if (action === 'accept') {
        await onAccept(insightId);
        setResolved((previous) => [...previous, insightId]);
        return;
      }
      await onFeedback?.(insightId, action, modifiedValue);
    } catch (error) {
      onError?.(error);
    }
  };

  if (loading) {
    return (
      <div className="spinner-wrap" data-testid="recommendations-loading">
        <span className="spinner" />
      </div>
    );
  }

  if (visible.length === 0) {
    return (
      <div className="empty-state" data-testid="recommendations-empty">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="ai-insights__grid" data-testid="recommendations-panel">
      {visible.map((insight) => (
        <InsightCard
          key={insight.id}
          {...insight}
          onFeedback={(id, action, modifiedValue) => {
            void handleFeedback(id, action, modifiedValue);
          }}
        />
      ))}
    </div>
  );
}
