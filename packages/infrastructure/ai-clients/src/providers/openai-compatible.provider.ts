import type {
  IAIProvider,
  CompletionRequest,
  CompletionResult,
  ClassificationRequest,
  ClassificationResult,
  EmbeddingResult,
} from '@packages/application-ai';
import {
  AIProviderUnavailableError,
  type AIProviderCapabilities,
} from '../types/provider.types';

export interface OpenAICompatibleProviderOptions {
  /** Endpoint that exposes /chat/completions and /embeddings, without a trailing slash. */
  baseUrl: string;
  model: string;
  /** Tag written into `source` on every result, e.g. "local" or "groq". */
  source: string;
  /** Omitted for self-hosted servers, which normally need no key. */
  apiKey?: string;
  timeoutMs?: number;
  supportsEmbeddings?: boolean;
  supportsVision?: boolean;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_ERROR_BODY_LENGTH = 300;

/**
 * OpenAICompatibleProvider — one client for every OpenAI-compatible endpoint.
 *
 * It is never the default. The gateway builds it only when a developer selects
 * a hosted provider on purpose, or points AI_LOCAL_SERVER_URL at a model server
 * they run themselves (llama.cpp, Ollama, vLLM, LM Studio), which keeps the
 * local path generative and free.
 */
export class OpenAICompatibleProvider implements IAIProvider {
  public readonly model: string;
  public readonly capabilities: AIProviderCapabilities;

  private readonly baseUrl: string;
  private readonly source: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;

  public constructor(options: OpenAICompatibleProviderOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.model = options.model;
    this.source = options.source;
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.capabilities = {
      generative: true,
      extractive: true,
      embeddings: options.supportsEmbeddings ?? true,
      classification: true,
      vision: options.supportsVision ?? false,
    };
  }

  public async complete(request: CompletionRequest): Promise<CompletionResult> {
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
    if (request.systemPrompt) messages.push({ role: 'system', content: request.systemPrompt });
    messages.push({ role: 'user', content: request.prompt });

    const payload = await this.post('/chat/completions', {
      model: request.model ?? this.model,
      messages,
      max_tokens: request.maxTokens ?? 512,
      temperature: request.temperature ?? 0.7,
    });

    const { text, tokensUsed } = readChatCompletion(payload, this.source);
    return { text, tokensUsed, model: request.model ?? this.model, source: this.source };
  }

  public async embed(text: string): Promise<EmbeddingResult> {
    const payload = await this.post('/embeddings', { model: this.model, input: text });
    return { embedding: readEmbedding(payload, this.source), model: this.model, source: this.source };
  }

  public async classify(request: ClassificationRequest): Promise<ClassificationResult> {
    const instruction =
      'Classify the text into exactly one of the listed categories. ' +
      'Reply with JSON only, no prose: {"category": "<one of the categories>", "confidence": <number between 0 and 1>}. ' +
      `Categories: ${request.categories.join(', ')}`;

    const result = await this.complete({
      prompt: request.text,
      systemPrompt: instruction,
      maxTokens: 64,
      temperature: 0,
    });

    const parsed = readClassification(result.text);
    if (!parsed) {
      throw new AIProviderUnavailableError(
        `${this.source} did not return a usable classification for the requested categories.`,
      );
    }
    return parsed;
  }

  public async isAvailable(): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}/models`, {
        method: 'GET',
        headers: this.headers(),
        signal: controller.signal,
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    return headers;
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();

      if (!response.ok) {
        throw new AIProviderUnavailableError(
          `${this.source} returned HTTP ${response.status}: ${truncate(text, MAX_ERROR_BODY_LENGTH)}`,
        );
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new AIProviderUnavailableError(`${this.source} returned a response that is not JSON.`);
      }
    } catch (error) {
      if (error instanceof AIProviderUnavailableError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AIProviderUnavailableError(`${this.source} did not answer within ${this.timeoutMs}ms.`);
      }
      throw new AIProviderUnavailableError(
        `${this.source} is unreachable: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

function readChatCompletion(payload: unknown, source: string): { text: string; tokensUsed: number } {
  if (typeof payload !== 'object' || payload === null) {
    throw new AIProviderUnavailableError(`${source} returned an unexpected completion payload.`);
  }
  const record = payload as Record<string, unknown>;
  const choices = record.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new AIProviderUnavailableError(`${source} returned a completion with no choices.`);
  }

  const first = choices[0];
  const message = typeof first === 'object' && first !== null ? (first as Record<string, unknown>).message : undefined;
  const content = typeof message === 'object' && message !== null ? (message as Record<string, unknown>).content : undefined;
  if (typeof content !== 'string' || content.trim() === '') {
    throw new AIProviderUnavailableError(`${source} returned a completion with no text.`);
  }

  const usage = record.usage;
  const totalTokens =
    typeof usage === 'object' && usage !== null ? (usage as Record<string, unknown>).total_tokens : undefined;

  return {
    text: content,
    tokensUsed: typeof totalTokens === 'number' ? totalTokens : Math.max(1, Math.ceil(content.length / 4)),
  };
}

function readEmbedding(payload: unknown, source: string): number[] {
  if (typeof payload !== 'object' || payload === null) {
    throw new AIProviderUnavailableError(`${source} returned an unexpected embedding payload.`);
  }
  const data = (payload as Record<string, unknown>).data;
  if (!Array.isArray(data) || data.length === 0) {
    throw new AIProviderUnavailableError(`${source} returned no embedding vectors.`);
  }

  const first = data[0];
  const embedding =
    typeof first === 'object' && first !== null ? (first as Record<string, unknown>).embedding : undefined;
  if (!Array.isArray(embedding) || !embedding.every((value) => typeof value === 'number')) {
    throw new AIProviderUnavailableError(`${source} returned an embedding that is not a list of numbers.`);
  }
  return embedding as number[];
}

function readClassification(text: string): ClassificationResult | null {
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(match[0]) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;

  const record = parsed as Record<string, unknown>;
  const category = record.category;
  const confidence = record.confidence;
  if (typeof category !== 'string' || category.trim() === '') return null;
  if (typeof confidence !== 'number' || Number.isNaN(confidence)) return null;

  return { category, confidence: Math.min(1, Math.max(0, confidence)) };
}

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength)}…`;
}
