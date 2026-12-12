import type {
  IAIProvider,
  CompletionRequest,
  CompletionResult,
  ClassificationRequest,
  ClassificationResult,
  EmbeddingResult,
} from '@packages/application-ai';
import { loadAIProviderConfig } from './config/ai-provider.config';
import { createAIProvider } from './providers/provider-factory';
import type {
  AIProviderCapabilities,
  AIProviderConfig,
  AIProviderKind,
  AIProviderStatus,
} from './types/provider.types';

export interface RoutingDecision {
  timestamp: string;
  requestType: 'complete' | 'embed' | 'classify';
  model: string;
  source: string;
  latencyMs: number;
  success: boolean;
  /** True when the provider answered below full capability (e.g. extractive only). */
  degraded?: boolean;
  error?: string;
}

export interface AIRoutingLog {
  log(decision: RoutingDecision): void;
  getLogs(): RoutingDecision[];
  clear(): void;
}

class InMemoryRoutingLog implements AIRoutingLog {
  private logs: RoutingDecision[] = [];
  private maxLogs = 1000;

  public log(decision: RoutingDecision): void {
    this.logs.push(decision);
    if (this.logs.length > this.maxLogs) {
      this.logs = this.logs.slice(-this.maxLogs);
    }
  }

  public getLogs(): RoutingDecision[] {
    return [...this.logs];
  }

  public clear(): void {
    this.logs = [];
  }
}

export interface AIGatewayDeps {
  /** Explicit provider instance. Bypasses provider selection (wiring and tests). */
  provider?: IAIProvider;
  /** Label used in routing logs when `provider` is supplied. Defaults to `local`. */
  providerKind?: AIProviderKind;
  /**
   * Overrides the local provider when the resolved kind is `local`. Kept for
   * callers that inject their own local implementation.
   */
  localProvider?: IAIProvider;
  routingLog?: AIRoutingLog;
  /** Pre-validated configuration. When omitted, the environment is read and validated. */
  config?: AIProviderConfig;
}

/**
 * AIGateway — the single entry point every AI feature uses.
 *
 * Provider selection happens once, in the constructor, from validated
 * configuration:
 *
 * - nothing configured → the free local provider (no API key, no network),
 * - AI_LOCAL_SERVER_URL → a model server the operator runs themselves,
 * - AI_GATEWAY_PROVIDER=groq|gemini|openai_compatible → an optional hosted
 *   provider that must carry a key, or the gateway refuses to build.
 *
 * A misconfigured provider therefore fails at startup, not in the middle of a
 * sale, and a local run never pretends to have a model it does not have: the
 * local results carry `degraded: true`, and requests the local provider cannot
 * serve raise AICapabilityUnavailableError instead of returning a guess.
 */
export class AIGateway implements IAIProvider {
  private readonly provider: IAIProvider;
  private readonly kind: AIProviderKind;
  private readonly model: string;
  private readonly capabilities?: AIProviderCapabilities;
  private readonly requiresApiKey: boolean;
  private readonly log: AIRoutingLog;

  public constructor(deps: AIGatewayDeps = {}) {
    this.log = deps.routingLog ?? new InMemoryRoutingLog();

    const resolved = resolveProvider(deps);
    this.provider = resolved.provider;
    this.kind = resolved.kind;
    this.model = resolved.model;
    this.capabilities = resolved.capabilities;
    this.requiresApiKey = resolved.requiresApiKey;
  }

  public async complete(request: CompletionRequest): Promise<CompletionResult> {
    const start = performance.now();
    try {
      const result = await this.provider.complete(request);
      this.logDecision('complete', result.model || this.model, start, true, isDegraded(result));
      return result;
    } catch (error) {
      this.logDecision('complete', this.model, start, false, false, describeError(error));
      throw error;
    }
  }

  public async embed(text: string): Promise<EmbeddingResult> {
    const start = performance.now();
    try {
      const result = await this.provider.embed(text);
      this.logDecision('embed', result.model || this.model, start, true, false);
      return result;
    } catch (error) {
      this.logDecision('embed', this.model, start, false, false, describeError(error));
      throw error;
    }
  }

  public async classify(request: ClassificationRequest): Promise<ClassificationResult> {
    const start = performance.now();
    try {
      const result = await this.provider.classify(request);
      this.logDecision('classify', this.model, start, true, false);
      return result;
    } catch (error) {
      this.logDecision('classify', this.model, start, false, false, describeError(error));
      throw error;
    }
  }

  public async isAvailable(): Promise<boolean> {
    try {
      return await this.provider.isAvailable();
    } catch {
      return false;
    }
  }

  /** Routing decisions recorded so far, oldest first. */
  public getRoutingLog(): RoutingDecision[] {
    return this.log.getLogs();
  }

  /** Which provider is active, what it can do, and whether it is degraded. */
  public async getStatus(): Promise<AIProviderStatus> {
    return {
      provider: this.kind,
      model: this.model,
      available: await this.isAvailable(),
      capabilities: this.capabilities,
      requiresApiKey: this.requiresApiKey,
      degraded: this.capabilities ? !this.capabilities.generative : false,
    };
  }

  private logDecision(
    requestType: RoutingDecision['requestType'],
    model: string,
    start: number,
    success: boolean,
    degraded: boolean,
    error?: string,
  ): void {
    this.log.log({
      timestamp: new Date().toISOString(),
      requestType,
      model,
      source: this.kind,
      latencyMs: performance.now() - start,
      success,
      degraded,
      error,
    });
  }
}

function resolveProvider(deps: AIGatewayDeps): {
  provider: IAIProvider;
  kind: AIProviderKind;
  model: string;
  capabilities?: AIProviderCapabilities;
  requiresApiKey: boolean;
} {
  if (deps.provider) {
    return {
      provider: deps.provider,
      kind: deps.providerKind ?? 'local',
      model: readModel(deps.provider) ?? 'custom',
      capabilities: readCapabilities(deps.provider),
      requiresApiKey: false,
    };
  }

  // Throws AIConfigurationError for a misconfigured provider, before any request.
  const config = deps.config ?? loadAIProviderConfig(process.env);

  if (config.provider === 'local' && deps.localProvider) {
    return {
      provider: deps.localProvider,
      kind: 'local',
      model: readModel(deps.localProvider) ?? 'local',
      capabilities: readCapabilities(deps.localProvider),
      requiresApiKey: false,
    };
  }

  return createAIProvider(config);
}

function readModel(provider: IAIProvider): string | undefined {
  const model = (provider as { model?: unknown }).model;
  return typeof model === 'string' && model.length > 0 ? model : undefined;
}

function readCapabilities(provider: IAIProvider): AIProviderCapabilities | undefined {
  const capabilities = (provider as { capabilities?: unknown }).capabilities;
  if (typeof capabilities !== 'object' || capabilities === null) return undefined;
  return capabilities as AIProviderCapabilities;
}

function isDegraded(result: CompletionResult): boolean {
  return (result as { degraded?: unknown }).degraded === true;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
