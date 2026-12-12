/**
 * Types for the deterministic product knowledge base that answers the in-app
 * assistant.
 *
 * Every answer describes what this software actually does, and names the
 * document and section it comes from, so a wrong answer is traceable rather
 * than authoritative-sounding.
 */

export type KnowledgeArea =
  | 'getting_started'
  | 'catalog'
  | 'inventory'
  | 'sales'
  | 'returns'
  | 'payments'
  | 'pricing_tax'
  | 'purchasing'
  | 'customers'
  | 'reports'
  | 'notifications'
  | 'sync_offline'
  | 'hardware'
  | 'security'
  | 'licensing'
  | 'errors'
  | 'configuration';

export type AnswerLanguage = 'ar' | 'en';

export interface BilingualText {
  readonly en: string;
  readonly ar: string;
}

export interface KnowledgeEntry {
  /** Stable id, used by tests and by the answer footer. */
  readonly id: string;
  readonly area: KnowledgeArea;
  /** Short human title, also used as the suggestion label. */
  readonly title: BilingualText;
  /** The canonical question this entry exists to answer. */
  readonly canonical: string;
  /** Other ways people write the same question: MSA, Egyptian, English, short, long. */
  readonly variants: readonly string[];
  /** Domain words that should pull this entry up even outside a full question. */
  readonly keywords: readonly string[];
  /**
   * Machine identifiers this topic owns, such as an error code. A query that
   * contains one exactly wins outright: someone typing STOCK_INSUFFICIENT is
   * naming the topic, not asking a question about it.
   */
  readonly identifiers?: readonly string[];
  readonly answer: BilingualText;
  /** Where the answer comes from: document and section. */
  readonly reference: string;
}

export interface KnowledgeMatch {
  readonly entry: KnowledgeEntry;
  readonly score: number;
  readonly confidence: number;
  readonly matchedTokens: readonly string[];
}

export interface AssistantAnswer {
  /** What the assistant says. Never a guess: either the entry or the fallback. */
  readonly answer: string;
  readonly language: AnswerLanguage;
  /** True only when a topic met the confidence threshold. */
  readonly matched: boolean;
  readonly topicId: string | null;
  readonly topicTitle: string | null;
  readonly area: KnowledgeArea | null;
  readonly confidence: number;
  readonly reference: string | null;
  /** Closest topics, offered when nothing matched confidently. */
  readonly suggestions: ReadonlyArray<{ id: string; title: string; score: number }>;
  readonly fallbackReason?: string;
}

export interface KnowledgeBaseStats {
  readonly entries: number;
  readonly variants: number;
  readonly variantsPerEntry: number;
  readonly areas: Readonly<Record<string, number>>;
}
