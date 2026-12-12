import type { IAIProvider } from '@packages/application-ai';
import {
  AIConfigurationError,
  type AIProviderCapabilities,
  type AIProviderConfig,
  type AIProviderKind,
} from '../types/provider.types';
import { HOSTED_PROVIDER_BASE_URLS } from '../config/ai-provider.config';
import { LocalDeterministicProvider, LOCAL_DETERMINISTIC_MODEL } from './local-deterministic.provider';
import { LocalModelProvider, hasNativeLocalModel } from './local-model.provider';
import { OpenAICompatibleProvider } from './openai-compatible.provider';

export interface ResolvedAIProvider {
  readonly kind: AIProviderKind;
  readonly model: string;
  readonly provider: IAIProvider;
  readonly capabilities: AIProviderCapabilities;
  readonly requiresApiKey: boolean;
}

/** Default model name used when a self-hosted server does not name one. */
const SELF_HOSTED_DEFAULT_MODEL = 'local-model';

/**
 * Builds the provider a validated configuration asks for.
 *
 * `local` never needs a key and never leaves the machine unless
 * AI_LOCAL_SERVER_URL names a server the operator runs. The hosted kinds are
 * only reachable when someone configures them on purpose.
 */
export function createAIProvider(config: AIProviderConfig): ResolvedAIProvider {
  return config.provider === 'local' ? createLocalProvider(config) : createHostedProvider(config);
}

/**
 * The free path, in order of preference:
 *   1. a self-hosted OpenAI-compatible server named by AI_LOCAL_SERVER_URL,
 *   2. the native on-device model inside the desktop or Android shell,
 *   3. the in-process deterministic provider (always available).
 */
export function createLocalProvider(config: AIProviderConfig): ResolvedAIProvider {
  if (config.localServerUrl) {
    const provider = new OpenAICompatibleProvider({
      baseUrl: normalizeOpenAIBaseUrl(config.localServerUrl),
      model: config.model ?? SELF_HOSTED_DEFAULT_MODEL,
      source: 'local',
      timeoutMs: config.timeoutMs,
    });
    return {
      kind: 'local',
      model: provider.model,
      provider,
      capabilities: provider.capabilities,
      requiresApiKey: false,
    };
  }

  if (hasNativeLocalModel()) {
    const provider = new LocalModelProvider();
    return {
      kind: 'local',
      model: config.model ?? 'native-local-model',
      provider,
      capabilities: provider.capabilities,
      requiresApiKey: false,
    };
  }

  const provider = new LocalDeterministicProvider();
  return {
    kind: 'local',
    model: LOCAL_DETERMINISTIC_MODEL,
    provider,
    capabilities: provider.capabilities,
    requiresApiKey: false,
  };
}

function createHostedProvider(config: AIProviderConfig): ResolvedAIProvider {
  const baseUrl = config.baseUrl ?? HOSTED_PROVIDER_BASE_URLS[config.provider];
  if (!baseUrl || !config.model) {
    throw new AIConfigurationError(
      `Provider "${config.provider}" needs both an endpoint and a model. Use loadAIProviderConfig to validate the ` +
        'environment before building the provider.',
    );
  }

  const provider = new OpenAICompatibleProvider({
    baseUrl,
    model: config.model,
    source: config.provider,
    apiKey: config.apiKey,
    timeoutMs: config.timeoutMs,
  });

  return {
    kind: config.provider,
    model: provider.model,
    provider,
    capabilities: provider.capabilities,
    requiresApiKey: !config.apiKey,
  };
}

/** llama.cpp, Ollama and vLLM all serve the OpenAI routes under /v1. */
export function normalizeOpenAIBaseUrl(value: string): string {
  const trimmed = value.replace(/\/+$/, '');
  return /\/v\d+$/.test(trimmed) ? trimmed : `${trimmed}/v1`;
}
