import { containsPhrase, normalizeText, tokenize } from './normalize';
import type {
  AnswerLanguage,
  AssistantAnswer,
  BilingualText,
  KnowledgeBaseStats,
  KnowledgeEntry,
  KnowledgeMatch,
} from './types';

/** Below this confidence the assistant says it does not know instead of guessing. */
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.55;

const MAX_SUGGESTIONS = 3;
const PHRASE_MATCH_CONFIDENCE = 0.92;
const MAX_CONFIDENCE = 1;

interface IndexedEntry {
  readonly entry: KnowledgeEntry;
  readonly tokens: ReadonlySet<string>;
  readonly phrases: readonly string[];
}

/**
 * ProductKnowledgeBase — a deterministic answer engine over this product's own
 * documentation.
 *
 * It is not a model and it never invents. It scores the question against every
 * entry using token overlap weighted by how rare each token is in the corpus,
 * plus phrase hits for wordings it was given, and it returns the best entry only
 * when the match is confident. Below the threshold it returns an explicit
 * "not covered" answer with the closest topics, because a confident wrong answer
 * about a refund rule or a tax rate is worse than admitting the gap.
 */
export class ProductKnowledgeBase {
  private readonly indexed: readonly IndexedEntry[];
  private readonly identifiers: ReadonlyArray<{ identifier: string; entry: KnowledgeEntry }>;
  private readonly documentFrequency: ReadonlyMap<string, number>;
  private readonly totalDocuments: number;
  private readonly medianIdf: number;

  public constructor(entries: readonly KnowledgeEntry[]) {
    if (entries.length === 0) throw new Error('ProductKnowledgeBase requires at least one entry');

    this.indexed = entries.map((entry) => indexEntry(entry));
    this.totalDocuments = this.indexed.length;

    // Longest first, so a specific code beats a shorter one that is a prefix.
    this.identifiers = entries
      .flatMap((entry) => (entry.identifiers ?? []).map((identifier) => ({ identifier, entry })))
      .sort((a, b) => b.identifier.length - a.identifier.length);

    const documentFrequency = new Map<string, number>();
    for (const indexedEntry of this.indexed) {
      for (const token of indexedEntry.tokens) {
        documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
      }
    }
    this.documentFrequency = documentFrequency;

    const idfs = [...documentFrequency.values()]
      .map((frequency) => this.idfFor(frequency))
      .sort((a, b) => a - b);
    this.medianIdf = idfs.length > 0 ? idfs[Math.floor(idfs.length / 2)] : 0;
  }

  public answer(
    question: string,
    options: { language?: AnswerLanguage; threshold?: number } = {},
  ): AssistantAnswer {
    const language = options.language ?? detectLanguage(question);
    const threshold = options.threshold ?? DEFAULT_CONFIDENCE_THRESHOLD;
    const ranked = this.search(question);
    const best = ranked[0];

    if (!best || best.confidence < threshold) {
      return {
        answer: buildFallback(language, ranked),
        language,
        matched: false,
        topicId: null,
        topicTitle: null,
        area: null,
        confidence: best?.confidence ?? 0,
        reference: null,
        suggestions: ranked.slice(0, MAX_SUGGESTIONS).map((match) => ({
          id: match.entry.id,
          title: match.entry.title[language],
          score: match.confidence,
        })),
        fallbackReason: best
          ? `best match "${best.entry.id}" scored ${best.confidence.toFixed(2)}, below the ${threshold.toFixed(2)} threshold`
          : 'no entry shared any distinctive token with the question',
      };
    }

    const title = best.entry.title[language];
    const footer =
      language === 'ar'
        ? `الموضوع: ${title} · المصدر: ${best.entry.reference}`
        : `Topic: ${title} · Source: ${best.entry.reference}`;
    return {
      answer: `${best.entry.answer[language]}\n\n${footer}`,
      language,
      matched: true,
      topicId: best.entry.id,
      topicTitle: title,
      area: best.entry.area,
      confidence: best.confidence,
      reference: best.entry.reference,
      suggestions: [],
    };
  }

  /** Ranked matches, best first. Used by answer() and by the tests. */
  public search(question: string): KnowledgeMatch[] {
    // Rule 1: an identifier the user typed wins outright. This is a match on
    // what they meant, not a similarity guess, and it is checked before any
    // phrase or token scoring so an exact code can never lose to a topic that
    // happens to share its words.
    const identifierMatches = this.matchIdentifiers(question);
    if (identifierMatches.length > 0) return identifierMatches;

    const queryTokens = tokenize(question);
    if (queryTokens.length === 0) return [];

    const normalizedQuery = phraseNormalize(question);
    const queryWeights = new Map(queryTokens.map((token) => [token, this.idf(token)]));
    const totalWeight = sum([...queryWeights.values()]);

    const matches: KnowledgeMatch[] = this.indexed.map((indexedEntry) => {
      const matchedTokens = queryTokens.filter((token) => indexedEntry.tokens.has(token));
      const coveredWeight = sum(matchedTokens.map((token) => queryWeights.get(token) ?? 0));

      const phraseHit = indexedEntry.phrases.some((phrase) => containsPhrase(normalizedQuery, phrase));
      const phraseBonus = phraseHit ? coveredWeight * 0.6 : 0;

      const coverage = totalWeight > 0 ? (coveredWeight + phraseBonus) / totalWeight : 0;
      const distinctiveHits = matchedTokens.filter((token) => this.idf(token) >= this.medianIdf).length;

      let confidence = coverage;
      if (distinctiveHits === 0) confidence *= 0.5;
      if (phraseHit) confidence = Math.max(confidence, PHRASE_MATCH_CONFIDENCE);

      return {
        entry: indexedEntry.entry,
        score: coveredWeight + phraseBonus,
        confidence: round(Math.min(MAX_CONFIDENCE, confidence)),
        matchedTokens,
      };
    });

    return matches
      .filter((match) => match.score > 0)
      .sort((a, b) => b.confidence - a.confidence || b.score - a.score);
  }

  /** Entries whose declared identifier appears in the question, best first. */
  private matchIdentifiers(question: string): KnowledgeMatch[] {
    const matched: KnowledgeMatch[] = [];

    for (const { identifier, entry } of this.identifiers) {
      if (!containsIdentifier(question, identifier)) continue;
      if (matched.some((match) => match.entry.id === entry.id)) continue;

      matched.push({
        entry,
        score: Number.POSITIVE_INFINITY,
        confidence: MAX_CONFIDENCE,
        matchedTokens: [identifier],
      });
    }

    return matched;
  }

  public stats(): KnowledgeBaseStats {
    const variants = this.indexed.reduce((total, item) => total + item.entry.variants.length, 0);
    const areas: Record<string, number> = {};
    for (const item of this.indexed) {
      areas[item.entry.area] = (areas[item.entry.area] ?? 0) + 1;
    }

    return {
      entries: this.indexed.length,
      variants,
      variantsPerEntry: round(variants / this.indexed.length),
      areas,
    };
  }

  public getEntry(id: string): KnowledgeEntry | undefined {
    return this.indexed.find((item) => item.entry.id === id)?.entry;
  }

  public listEntries(): readonly KnowledgeEntry[] {
    return this.indexed.map((item) => item.entry);
  }

  private idf(token: string): number {
    return this.idfFor(this.documentFrequency.get(token) ?? 0);
  }

  private idfFor(documentFrequency: number): number {
    return Math.log(1 + this.totalDocuments / Math.max(1, documentFrequency));
  }
}

function indexEntry(entry: KnowledgeEntry): IndexedEntry {
  const sources = [
    entry.canonical,
    ...entry.variants,
    ...entry.keywords,
    entry.title.en,
    entry.title.ar,
  ];
  const tokens = new Set(sources.flatMap((source) => tokenize(source)));
  const phrases = [entry.canonical, ...entry.variants]
    .map((source) => phraseNormalize(source))
    .filter((phrase) => phrase.length > 0);

  return { entry, tokens, phrases };
}

/**
 * True when the question contains `identifier` as a whole identifier, as typed.
 * Case-sensitive on purpose: CONFLICT is a code, conflict is a word.
 */
function containsIdentifier(question: string, identifier: string): boolean {
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}([^\\p{L}\\p{N}_]|$)`, 'u').test(question);
}

/** Punctuation-free form used for phrase comparison ("...working?" == "...working"). */
function phraseNormalize(text: string): string {
  return normalizeText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function detectLanguage(question: string): AnswerLanguage {
  return /[\u0600-\u06FF]/.test(question) ? 'ar' : 'en';
}

function buildFallback(language: AnswerLanguage, ranked: readonly KnowledgeMatch[]): string {
  const suggestions = ranked.slice(0, MAX_SUGGESTIONS);

  if (language === 'ar') {
    const lines = [
      'لا توجد إجابة موثقة لهذا السؤال في دليل البرنامج، ولن أخمّن.',
      'أقرب المواضيع المتاحة:',
      ...suggestions.map((match) => `• ${match.entry.title.ar}`),
      'للحصول على مساعدة: راجع قسم المساعدة في البرنامج، أو اسأل مدير النظام، أو تواصل مع الدعم الفني.',
    ];
    return lines.join('\n');
  }

  const lines = [
    'This question is not covered by the product documentation, so I will not guess at an answer.',
    'Closest topics that are covered:',
    ...suggestions.map((match) => `• ${match.entry.title.en}`),
    'For help: see the in-app help section, ask your system administrator, or contact technical support.',
  ];
  return lines.join('\n');
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function round(value: number): number {
  return Number(value.toFixed(4));
}

/** Helper for entry authors: keeps the bilingual shape obvious at the call site. */
export function text(en: string, ar: string): BilingualText {
  return { en, ar };
}
