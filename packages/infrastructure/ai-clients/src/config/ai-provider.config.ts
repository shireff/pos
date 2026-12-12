import {
  AI_PROVIDER_KINDS,
  AIConfigurationError,
  type AIProviderConfig,
  type AIProviderKind,
} from '../types/provider.types';

export type EnvLike = Record<string, string | undefined>;

/**
 * Environment variables that select the AI provider. Unset means the free
 * local provider: no API key, no account, no network.
 */
export const AI_ENV_VARS = {
  provider: 'AI_GATEWAY_PROVIDER',
  apiKey: 'AI_API_KEY',
  baseUrl: 'AI_BASE_URL',
  model: 'AI_MODEL',
  localServerUrl: 'AI_LOCAL_SERVER_URL',
  timeoutMs: 'AI_TIMEOUT_MS',
} as const;

export const DEFAULT_AI_TIMEOUT_MS = 20_000;

/**
 * Default endpoints for the named hosted providers. They are only reached when
 * someone selects that provider on purpose; nothing in the product requires
 * them.
 */
export const HOSTED_PROVIDER_BASE_URLS: Partial<Record<AIProviderKind, string>> = {
  groq: 'https://api.groq.com/openai/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
};

/**
 * Reads and validates the AI provider configuration.
 *
 * Every failure here is a configuration error raised at startup: an unknown
 * provider name, a hosted provider without a key, or a "local" server address
 * that is not on this machine or the local network. Nothing is validated lazily
 * on the first request.
 */
export function loadAIProviderConfig(env: EnvLike = process.env): AIProviderConfig {
  const provider = readProviderKind(env);
  const timeoutMs = readTimeoutMs(env);
  const model = readEnv(env, AI_ENV_VARS.model);
  const apiKey = readEnv(env, AI_ENV_VARS.apiKey);

  if (provider === 'local') {
    const localServerUrl = readEnv(env, AI_ENV_VARS.localServerUrl);
    if (localServerUrl && !isLoopbackOrPrivateUrl(localServerUrl)) {
      throw new AIConfigurationError(
        `${AI_ENV_VARS.localServerUrl} must point at a machine you run (localhost, a loopback address or a private ` +
          `network host), but it points at "${localServerUrl}". The local provider is free by design; use ` +
          `${AI_ENV_VARS.provider}=openai_compatible with ${AI_ENV_VARS.apiKey} if you mean to call a hosted service.`,
      );
    }
    return { provider, model, timeoutMs, localServerUrl };
  }

  const baseUrl = readEnv(env, AI_ENV_VARS.baseUrl) ?? HOSTED_PROVIDER_BASE_URLS[provider];
  if (!baseUrl) {
    throw new AIConfigurationError(
      `${AI_ENV_VARS.provider}=${provider} needs an endpoint: set ${AI_ENV_VARS.baseUrl}.`,
    );
  }
  if (!isHttpUrl(baseUrl)) {
    throw new AIConfigurationError(
      `${AI_ENV_VARS.baseUrl} must be an http(s) URL, but it is "${baseUrl}".`,
    );
  }
  if (!model) {
    // Model names change often, so the project does not ship a default that can
    // go stale: the operator names the model they are paying for.
    throw new AIConfigurationError(
      `${AI_ENV_VARS.provider}=${provider} needs a model: set ${AI_ENV_VARS.model} to the model you want to use. ` +
        'Leave the provider unset to use the free local provider instead.',
    );
  }

  const isSelfHosted = isLoopbackOrPrivateUrl(baseUrl);
  if (!apiKey && !isSelfHosted) {
    throw new AIConfigurationError(
      `${AI_ENV_VARS.provider}=${provider} points at the hosted endpoint "${baseUrl}", which needs a key: set ` +
        `${AI_ENV_VARS.apiKey}. Leave ${AI_ENV_VARS.provider} unset to run on the free local provider, which needs no ` +
        'key and no network.',
    );
  }

  return { provider, model, apiKey, baseUrl, timeoutMs };
}

export function readProviderKind(env: EnvLike = process.env): AIProviderKind {
  const raw = readEnv(env, AI_ENV_VARS.provider);
  if (!raw) return 'local';

  const normalized = raw.toLowerCase().replace(/-/g, '_');
  if ((AI_PROVIDER_KINDS as readonly string[]).includes(normalized)) {
    return normalized as AIProviderKind;
  }

  throw new AIConfigurationError(
    `Unknown AI provider "${raw}" in ${AI_ENV_VARS.provider}. Allowed values: ${AI_PROVIDER_KINDS.join(', ')}. ` +
      `Leave ${AI_ENV_VARS.provider} unset to use the free local provider.`,
  );
}

/** True for localhost, loopback and RFC1918 / link-local / mDNS addresses. */
export function isLoopbackOrPrivateUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (hostname === 'localhost' || hostname === '::1' || hostname === '0.0.0.0') return true;
  if (/^127\./.test(hostname)) return true;
  if (/^10\./.test(hostname)) return true;
  if (/^192\.168\./.test(hostname)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(hostname)) return true;
  if (/^169\.254\./.test(hostname)) return true;
  if (/\.local$/.test(hostname)) return true;
  return false;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function readTimeoutMs(env: EnvLike): number {
  const raw = readEnv(env, AI_ENV_VARS.timeoutMs);
  if (!raw) return DEFAULT_AI_TIMEOUT_MS;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new AIConfigurationError(
      `${AI_ENV_VARS.timeoutMs} must be a positive whole number of milliseconds, but it is "${raw}".`,
    );
  }
  return parsed;
}

function readEnv(env: EnvLike, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}
