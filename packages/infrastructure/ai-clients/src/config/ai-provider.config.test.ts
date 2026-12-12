import { describe, it, expect } from 'vitest';
import {
  AI_ENV_VARS,
  DEFAULT_AI_TIMEOUT_MS,
  isLoopbackOrPrivateUrl,
  loadAIProviderConfig,
  readProviderKind,
} from './ai-provider.config';
import { AIConfigurationError } from '../types/provider.types';

describe('loadAIProviderConfig', () => {
  it('defaults to the free local provider when nothing is configured', () => {
    const config = loadAIProviderConfig({});

    expect(config.provider).toBe('local');
    expect(config.apiKey).toBeUndefined();
    expect(config.localServerUrl).toBeUndefined();
    expect(config.timeoutMs).toBe(DEFAULT_AI_TIMEOUT_MS);
  });

  it('treats an empty provider variable as unset', () => {
    expect(readProviderKind({ [AI_ENV_VARS.provider]: '   ' })).toBe('local');
  });

  it('accepts a self-hosted server for the local provider', () => {
    const config = loadAIProviderConfig({
      [AI_ENV_VARS.localServerUrl]: 'http://127.0.0.1:8080',
      [AI_ENV_VARS.model]: 'qwen2.5-7b-instruct',
    });

    expect(config.provider).toBe('local');
    expect(config.localServerUrl).toBe('http://127.0.0.1:8080');
    expect(config.model).toBe('qwen2.5-7b-instruct');
  });

  it('refuses to use a public endpoint as the local provider', () => {
    expect(() =>
      loadAIProviderConfig({ [AI_ENV_VARS.localServerUrl]: 'https://api.example.com/v1' }),
    ).toThrow(AIConfigurationError);

    expect(() =>
      loadAIProviderConfig({ [AI_ENV_VARS.localServerUrl]: 'https://api.example.com/v1' }),
    ).toThrow(/local provider is free by design/);
  });

  it('rejects an unknown provider name and lists the allowed values', () => {
    let error: unknown;
    try {
      loadAIProviderConfig({ [AI_ENV_VARS.provider]: 'mistral-hosted' });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(AIConfigurationError);
    expect((error as AIConfigurationError).code).toBe('AI_CONFIGURATION_ERROR');
    expect((error as Error).message).toContain('local, groq, gemini, openai_compatible');
  });

  it('fails when a hosted provider is configured without a key', () => {
    let error: unknown;
    try {
      loadAIProviderConfig({
        [AI_ENV_VARS.provider]: 'groq',
        [AI_ENV_VARS.model]: 'some-model',
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(AIConfigurationError);
    expect((error as Error).message).toContain(AI_ENV_VARS.apiKey);
    expect((error as Error).message).toContain('free local provider');
  });

  it('fails when a hosted provider is configured without a model', () => {
    expect(() =>
      loadAIProviderConfig({
        [AI_ENV_VARS.provider]: 'gemini',
        [AI_ENV_VARS.apiKey]: 'test-key',
      }),
    ).toThrow(/needs a model/);
  });

  it('builds a hosted provider from an explicit key, model and endpoint', () => {
    const config = loadAIProviderConfig({
      [AI_ENV_VARS.provider]: 'openai_compatible',
      [AI_ENV_VARS.baseUrl]: 'https://llm.example.com/v1',
      [AI_ENV_VARS.apiKey]: 'test-key',
      [AI_ENV_VARS.model]: 'some-model',
      [AI_ENV_VARS.timeoutMs]: '5000',
    });

    expect(config.provider).toBe('openai_compatible');
    expect(config.baseUrl).toBe('https://llm.example.com/v1');
    expect(config.timeoutMs).toBe(5000);
  });

  it('allows a self-hosted OpenAI-compatible endpoint to run without a key', () => {
    const config = loadAIProviderConfig({
      [AI_ENV_VARS.provider]: 'openai_compatible',
      [AI_ENV_VARS.baseUrl]: 'http://192.168.1.20:11434/v1',
      [AI_ENV_VARS.model]: 'llama3.1',
    });

    expect(config.apiKey).toBeUndefined();
    expect(config.baseUrl).toBe('http://192.168.1.20:11434/v1');
  });

  it('rejects a non-numeric timeout', () => {
    expect(() => loadAIProviderConfig({ [AI_ENV_VARS.timeoutMs]: 'soon' })).toThrow(AIConfigurationError);
  });

  it('rejects a base URL that is not http(s)', () => {
    expect(() =>
      loadAIProviderConfig({
        [AI_ENV_VARS.provider]: 'openai_compatible',
        [AI_ENV_VARS.baseUrl]: 'ftp://llm.example.com',
        [AI_ENV_VARS.apiKey]: 'test-key',
        [AI_ENV_VARS.model]: 'some-model',
      }),
    ).toThrow(/http\(s\) URL/);
  });
});

describe('isLoopbackOrPrivateUrl', () => {
  it.each([
    'http://localhost:8080',
    'http://127.0.0.1:8080/v1',
    'http://10.0.0.5:8000',
    'http://192.168.0.10:11434',
    'http://172.16.4.2:8000',
    'http://[::1]:8080',
    'http://workstation.local:8080',
  ])('accepts %s', (url) => {
    expect(isLoopbackOrPrivateUrl(url)).toBe(true);
  });

  it.each([
    'https://api.groq.com/openai/v1',
    'https://generativelanguage.googleapis.com/v1beta/openai',
    'http://8.8.8.8',
    'not-a-url',
  ])('rejects %s', (url) => {
    expect(isLoopbackOrPrivateUrl(url)).toBe(false);
  });
});
