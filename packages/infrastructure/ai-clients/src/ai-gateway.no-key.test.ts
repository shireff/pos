import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AIGateway } from './ai-gateway';
import { AI_ENV_VARS } from './config/ai-provider.config';
import {
  LOCAL_DETERMINISTIC_LIMITATION,
  LOCAL_DETERMINISTIC_MODEL,
} from './providers/local-deterministic.provider';
import { AICapabilityUnavailableError, AIConfigurationError } from './types/provider.types';

/**
 * The proof that matters: the AI path runs with no environment variables set,
 * no API key and no network. `fetch` is replaced with a function that throws, so
 * any attempt to reach a provider over the network fails the test loudly.
 */
const AI_ENV_KEYS = Object.values(AI_ENV_VARS);

describe('AI gateway with no key and no network', () => {
  const savedEnv = new Map<string, string | undefined>();
  let networkAttempts = 0;

  beforeEach(() => {
    for (const key of AI_ENV_KEYS) {
      savedEnv.set(key, process.env[key]);
      delete process.env[key];
    }
    networkAttempts = 0;
    vi.stubGlobal('fetch', () => {
      networkAttempts += 1;
      throw new Error('network access attempted: the offline AI path must not use the network');
    });
  });

  afterEach(() => {
    for (const key of AI_ENV_KEYS) {
      const previous = savedEnv.get(key);
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
    savedEnv.clear();
    vi.unstubAllGlobals();
  });

  it('builds on the local provider with nothing configured', async () => {
    const gateway = new AIGateway();

    const status = await gateway.getStatus();

    expect(status.provider).toBe('local');
    expect(status.model).toBe(LOCAL_DETERMINISTIC_MODEL);
    expect(status.available).toBe(true);
    expect(status.requiresApiKey).toBe(false);
    expect(status.capabilities?.generative).toBe(false);
    expect(status.degraded).toBe(true);
  });

  it('answers a question from the supplied data without a model or a network', async () => {
    const gateway = new AIGateway();

    const result = await gateway.complete({
      prompt: [
        'Answer only from the context.',
        'Question: what is the reorder point for SKU-1042?',
        'Current stock: 12 units at the main warehouse.',
        'Reorder point: 20 units.',
      ].join('\n'),
    });

    expect(result.source).toBe('local');
    expect(result.model).toBe(LOCAL_DETERMINISTIC_MODEL);
    expect(result.text).toContain('Reorder point: 20 units.');
    expect(networkAttempts).toBe(0);
  });

  it('says so plainly when the question needs a generative model', async () => {
    const gateway = new AIGateway();

    const result = await gateway.complete({
      prompt:
        'You are a helpful store assistant.\n\nQuestion: What were my top selling products last week?\n\nContext: Store KPIs and recent events.',
    });

    expect(result.text).toBe(LOCAL_DETERMINISTIC_LIMITATION);
    expect(result.source).toBe('local');
    expect(networkAttempts).toBe(0);
  });

  it('refuses an image request instead of faking an extraction', async () => {
    const gateway = new AIGateway();

    await expect(
      gateway.complete({ prompt: 'Extract structured invoice data from the image reference: invoice-22.png' }),
    ).rejects.toBeInstanceOf(AICapabilityUnavailableError);
    expect(networkAttempts).toBe(0);
  });

  it('embeds and classifies offline', async () => {
    const gateway = new AIGateway();

    const embedding = await gateway.embed('refund for damaged goods');
    const classification = await gateway.classify({
      text: 'customer wants a refund for damaged goods',
      categories: ['refund request', 'supplier invoice'],
    });

    expect(embedding.embedding).toHaveLength(128);
    expect(embedding.source).toBe('local');
    expect(classification.category).toBe('refund request');
    expect(networkAttempts).toBe(0);
  });

  it('records the degraded local decisions in the routing log', async () => {
    const gateway = new AIGateway();

    await gateway.complete({ prompt: 'Question: what is the reorder point?\nReorder point: 20 units.' });

    const decisions = gateway.getRoutingLog();
    expect(decisions).toHaveLength(1);
    expect(decisions[0].source).toBe('local');
    expect(decisions[0].success).toBe(true);
    expect(decisions[0].degraded).toBe(true);
  });

  it('fails at construction, not mid-request, when a hosted provider has no key', () => {
    process.env[AI_ENV_VARS.provider] = 'groq';
    process.env[AI_ENV_VARS.model] = 'some-model';

    expect(() => new AIGateway()).toThrow(AIConfigurationError);
    expect(() => new AIGateway()).toThrow(new RegExp(AI_ENV_VARS.apiKey));
  });

  it('fails at construction when the local provider points at a public endpoint', () => {
    process.env[AI_ENV_VARS.localServerUrl] = 'https://api.example.com/v1';

    expect(() => new AIGateway()).toThrow(AIConfigurationError);
  });
});
