/**
 * Provider-agnostic types for the AI gateway.
 *
 * The gateway ships with a free local provider that needs no API key and no
 * network, and that provider is the default. Hosted providers (Groq, Gemini or
 * any other OpenAI-compatible endpoint) are opt-in overrides: they are only
 * constructed when someone configures them explicitly, and a hosted provider
 * configured without a key fails at construction time instead of at request
 * time.
 */

export type AIProviderKind = 'local' | 'groq' | 'gemini' | 'openai_compatible';

export const AI_PROVIDER_KINDS: readonly AIProviderKind[] = [
  'local',
  'groq',
  'gemini',
  'openai_compatible',
];

/**
 * What a provider can actually do. Features use this to degrade honestly:
 * a provider without `generative` may quote and compute but must not pretend to
 * compose an answer, and a provider without `vision` cannot read an image.
 */
export interface AIProviderCapabilities {
  /** Free-form text generation. */
  readonly generative: boolean;
  /** Quoting or summarising facts already present in the supplied data. */
  readonly extractive: boolean;
  readonly embeddings: boolean;
  readonly classification: boolean;
  /** Image or scanned-document input (invoice OCR). */
  readonly vision: boolean;
}

export interface AIProviderStatus {
  readonly provider: AIProviderKind;
  readonly model: string;
  readonly available: boolean;
  readonly capabilities?: AIProviderCapabilities;
  /** True when the provider needs an API key that a paid service issues. */
  readonly requiresApiKey: boolean;
  /** True when the active provider is running below full capability. */
  readonly degraded: boolean;
}

export interface AIProviderConfig {
  readonly provider: AIProviderKind;
  readonly model?: string;
  readonly apiKey?: string;
  readonly baseUrl?: string;
  /** Free self-hosted OpenAI-compatible server (llama.cpp, Ollama, vLLM). */
  readonly localServerUrl?: string;
  readonly timeoutMs: number;
}

/**
 * Raised when the AI configuration is wrong (unknown provider, hosted provider
 * without a key, a "local" URL that is not on this machine or the local
 * network). Thrown while the gateway is constructed, so a misconfiguration
 * surfaces at startup rather than mid-sale.
 */
export class AIConfigurationError extends Error {
  public readonly code = 'AI_CONFIGURATION_ERROR' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'AIConfigurationError';
  }
}

/**
 * Raised when the active provider cannot perform the requested kind of work,
 * for example an image request against a text-only local model. Callers should
 * surface this as "AI unavailable for this request" instead of inventing a
 * result.
 */
export class AICapabilityUnavailableError extends Error {
  public readonly code = 'AI_CAPABILITY_UNAVAILABLE' as const;
  public readonly capability: keyof AIProviderCapabilities;

  public constructor(capability: keyof AIProviderCapabilities, message: string) {
    super(message);
    this.name = 'AICapabilityUnavailableError';
    this.capability = capability;
  }
}

/** Raised when a provider is reachable in configuration but failed to answer. */
export class AIProviderUnavailableError extends Error {
  public readonly code = 'AI_PROVIDER_UNAVAILABLE' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'AIProviderUnavailableError';
  }
}
