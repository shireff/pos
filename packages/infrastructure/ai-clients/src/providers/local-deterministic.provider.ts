import type {
  IAIProvider,
  CompletionRequest,
  CompletionResult,
  ClassificationRequest,
  ClassificationResult,
  EmbeddingResult,
} from '@packages/application-ai';
import { AICapabilityUnavailableError, type AIProviderCapabilities } from '../types/provider.types';

/** Model id reported for extractive answers produced in-process. */
export const LOCAL_DETERMINISTIC_MODEL = 'local-deterministic-v1';
/** Model id reported for the lexical embedding vectors produced in-process. */
export const LOCAL_LEXICAL_EMBEDDING_MODEL = 'local-lexical-embed-v1';

/**
 * Returned instead of an answer when the request needs a generative model and
 * none is configured. It is a plain statement of the limit, never a fabricated
 * answer.
 */
export const LOCAL_DETERMINISTIC_LIMITATION =
  '[local model limitation] No generative model is configured, so this answer was not produced. ' +
  'The built-in offline model can quote facts already present in the data it is given, and it can embed and ' +
  'classify text, but it cannot compose a free-form answer. Set AI_LOCAL_SERVER_URL to a self-hosted model ' +
  'server you run yourself (llama.cpp, Ollama or vLLM, all free) to enable generation, or configure an optional ' +
  'provider.';

const DEFAULT_EMBEDDING_DIMENSIONS = 128;
const MAX_QUOTED_LINES = 3;
const MAX_QUOTED_LINE_LENGTH = 220;
const MIN_TOKEN_LENGTH = 2;
const MIN_PREFIX_MATCH_LENGTH = 3;

const EXTRACTIVE_HEADER =
  '[local extractive answer] No generative model is configured. These lines are quoted from the data supplied in the request:';

/**
 * Any prompt that hands the provider an image to read. The local provider has
 * no vision, so it refuses instead of returning an empty extraction that a
 * user could mistake for a real one.
 */
const IMAGE_REFERENCE_PATTERN =
  /(data:image\/)|(\bimage reference\b)|(\b(?:scan|photo|photograph)\b)|(\.(png|jpe?g|gif|webp|bmp|tiff?)\b)/i;

const QUESTION_PREFIX_PATTERN = /^(?:question|q)\s*:/i;

const STOPWORDS = new Set<string>([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'any', 'can', 'had', 'her', 'was', 'one', 'our',
  'out', 'day', 'get', 'has', 'him', 'his', 'how', 'its', 'new', 'now', 'old', 'see', 'two', 'who', 'boy',
  'did', 'she', 'use', 'way', 'may', 'say', 'too', 'this', 'that', 'with', 'from', 'have', 'they', 'will',
  'would', 'there', 'their', 'what', 'about', 'which', 'when', 'your', 'into', 'than', 'then', 'them',
  'these', 'such', 'only', 'over', 'also', 'been', 'were', 'being', 'does', 'each', 'more', 'most', 'some',
  'please', 'given', 'following', 'provide', 'return', 'using', 'only', 'answer', 'question', 'context',
  'من', 'في', 'على', 'إلى', 'عن', 'أن', 'هذا', 'هذه', 'التي', 'الذي', 'مع', 'كان', 'لا', 'ما',
]);

export interface LocalDeterministicProviderOptions {
  /** Embedding vector length. Defaults to 128. */
  embeddingDimensions?: number;
}

/**
 * Result of an extractive answer. `degraded` is always true: this provider has
 * no generative model, and every consumer is told so.
 */
export interface LocalCompletionResult extends CompletionResult {
  readonly degraded: boolean;
  readonly capability: 'extractive';
}

interface ScoredLine {
  line: string;
  index: number;
  matches: number;
  score: number;
}

/**
 * LocalDeterministicProvider — the always-available offline provider.
 *
 * It is pure TypeScript: no model file, no API key, no socket, no network. It
 * does real work, deterministically:
 *
 * - `complete` returns an extractive answer: lines quoted verbatim from the
 *   data in the request, or an explicit statement that no generative model is
 *   configured. It never invents text or numbers.
 * - `embed` returns a normalised lexical (hashed bag-of-words) vector.
 * - `classify` scores the requested categories against the text and reports
 *   zero confidence when there is no lexical evidence.
 *
 * A real local LLM is used instead when one is available: the native Tauri or
 * Capacitor model, or a self-hosted server named by AI_LOCAL_SERVER_URL.
 */
export class LocalDeterministicProvider implements IAIProvider {
  public readonly model = LOCAL_DETERMINISTIC_MODEL;
  public readonly capabilities: AIProviderCapabilities = {
    generative: false,
    extractive: true,
    embeddings: true,
    classification: true,
    vision: false,
  };

  private readonly dimensions: number;

  public constructor(options: LocalDeterministicProviderOptions = {}) {
    const dimensions = options.embeddingDimensions ?? DEFAULT_EMBEDDING_DIMENSIONS;
    if (!Number.isInteger(dimensions) || dimensions <= 0) {
      throw new Error(`LocalDeterministicProvider: embeddingDimensions must be a positive integer, got ${dimensions}`);
    }
    this.dimensions = dimensions;
  }

  public async complete(request: CompletionRequest): Promise<LocalCompletionResult> {
    if (IMAGE_REFERENCE_PATTERN.test(request.prompt)) {
      throw new AICapabilityUnavailableError(
        'vision',
        `The local provider (${LOCAL_DETERMINISTIC_MODEL}) cannot read images, so this request cannot be answered offline. ` +
          'Run a vision-capable model on your own machine and point AI_LOCAL_SERVER_URL at it, or configure an optional provider.',
      );
    }

    const question = extractQuestion(request.prompt);
    const quoted = extractSupportingLines(request.prompt, question);
    const text = quoted.length > 0 ? `${EXTRACTIVE_HEADER}\n${quoted.join('\n')}` : LOCAL_DETERMINISTIC_LIMITATION;

    return {
      text,
      tokensUsed: estimateTokens(text),
      model: this.model,
      source: 'local',
      degraded: true,
      capability: 'extractive',
    };
  }

  public async embed(text: string): Promise<EmbeddingResult> {
    const vector = new Array<number>(this.dimensions).fill(0);
    for (const token of tokenize(text)) {
      const bucket = fnv1a(token) % this.dimensions;
      vector[bucket] += 1;
    }

    let sumOfSquares = 0;
    for (const value of vector) sumOfSquares += value * value;
    const norm = Math.sqrt(sumOfSquares);
    const embedding = norm > 0 ? vector.map((value) => Number((value / norm).toFixed(6))) : vector;

    return { embedding, model: LOCAL_LEXICAL_EMBEDDING_MODEL, source: 'local' };
  }

  public async classify(request: ClassificationRequest): Promise<ClassificationResult> {
    const textTokens = new Set(tokenize(request.text));
    let bestCategory = '';
    let bestScore = 0;
    let totalScore = 0;

    for (const category of request.categories) {
      const score = countCategoryMatches(tokenize(category), textTokens);
      totalScore += score;
      if (score > bestScore) {
        bestScore = score;
        bestCategory = category;
      }
    }

    // No lexical evidence: an empty category with zero confidence is the honest
    // answer, and the caller can treat it as "the local model does not know".
    if (bestScore === 0) return { category: '', confidence: 0 };

    return { category: bestCategory, confidence: Number((bestScore / totalScore).toFixed(4)) };
  }

  public async isAvailable(): Promise<boolean> {
    return true;
  }
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= MIN_TOKEN_LENGTH && !STOPWORDS.has(token));
}

/** FNV-1a, used to spread tokens over embedding buckets deterministically. */
function fnv1a(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function countCategoryMatches(categoryTokens: string[], textTokens: Set<string>): number {
  const uniqueCategoryTokens = new Set(categoryTokens);
  let matches = 0;
  for (const token of uniqueCategoryTokens) {
    if (textTokens.has(token)) {
      matches += 1;
      continue;
    }
    if (token.length < MIN_PREFIX_MATCH_LENGTH) continue;
    for (const textToken of textTokens) {
      if (textToken.startsWith(token)) {
        matches += 1;
        break;
      }
    }
  }
  return matches;
}

/**
 * The question a prompt is asking: an explicit "Question:" line, else the last
 * line that ends in a question mark, else the last line.
 */
function extractQuestion(prompt: string): string {
  const lines = prompt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    const prefix = /^(?:question|q)\s*:\s*/i.exec(line);
    if (prefix) return line.slice(prefix[0].length).trim();
    if (line.endsWith('?')) return line;
  }

  return lines.length > 0 ? lines[lines.length - 1] : '';
}

/**
 * Lines from the prompt that share vocabulary with the question, quoted
 * verbatim. Lines with no overlap are not quoted, so the answer never drifts
 * into invented content.
 */
function extractSupportingLines(prompt: string, question: string): string[] {
  const questionTokens = new Set(tokenize(question));
  const questionLine = question.toLowerCase();
  const scored: ScoredLine[] = [];

  prompt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .forEach((line, index) => {
      if (line.length < 4 || line.length > MAX_QUOTED_LINE_LENGTH) return;
      // Never quote the question itself back as if it were the answer.
      if (line.toLowerCase() === questionLine) return;
      if (QUESTION_PREFIX_PATTERN.test(line)) return;

      const lineTokens = new Set(tokenize(line));
      let matches = 0;
      for (const token of questionTokens) {
        if (token.length < MIN_PREFIX_MATCH_LENGTH) continue;
        if (lineTokens.has(token)) {
          matches += 1;
          continue;
        }
        for (const lineToken of lineTokens) {
          if (lineToken.startsWith(token) || token.startsWith(lineToken)) {
            matches += 1;
            break;
          }
        }
      }
      if (matches === 0) return;

      let score = matches * 2;
      if (/\d/.test(line)) score += 1;
      if (/[:=]\s*\S/.test(line)) score += 1;
      scored.push({ line, index, matches, score });
    });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored
    .slice(0, MAX_QUOTED_LINES)
    .sort((a, b) => a.index - b.index)
    .map((entry) => `- ${entry.line}`);
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
