import { describe, it, expect } from 'vitest';
import {
  LOCAL_DETERMINISTIC_LIMITATION,
  LOCAL_DETERMINISTIC_MODEL,
  LOCAL_LEXICAL_EMBEDDING_MODEL,
  LocalDeterministicProvider,
} from './local-deterministic.provider';
import { AICapabilityUnavailableError } from '../types/provider.types';

const STOCK_PROMPT = [
  'You are a store assistant. Answer only from the context below.',
  '',
  'Question: what is the reorder point for SKU-1042?',
  '',
  'Current stock: 12 units at the main warehouse.',
  'Reorder point: 20 units.',
  'Last delivery: 2026-12-02 from Nile Supplies.',
].join('\n');

describe('LocalDeterministicProvider', () => {
  it('is always available and declares what it cannot do', async () => {
    const provider = new LocalDeterministicProvider();

    expect(await provider.isAvailable()).toBe(true);
    expect(provider.capabilities.generative).toBe(false);
    expect(provider.capabilities.extractive).toBe(true);
    expect(provider.capabilities.embeddings).toBe(true);
    expect(provider.capabilities.vision).toBe(false);
  });

  it('answers by quoting the matching line instead of generating text', async () => {
    const provider = new LocalDeterministicProvider();

    const result = await provider.complete({ prompt: STOCK_PROMPT });

    expect(result.source).toBe('local');
    expect(result.model).toBe(LOCAL_DETERMINISTIC_MODEL);
    expect(result.degraded).toBe(true);
    expect(result.text).toContain('Reorder point: 20 units.');
    expect(result.text).not.toContain('Current stock: 12 units');
    expect(result.text).toContain('No generative model is configured');
    expect(result.tokensUsed).toBeGreaterThan(0);
  });

  it('states the limitation instead of inventing an answer', async () => {
    const provider = new LocalDeterministicProvider();

    const result = await provider.complete({
      prompt:
        'You are a helpful store assistant.\n\nQuestion: What were my top selling products last week?\n\nContext: Store KPIs and recent events.',
    });

    expect(result.text).toBe(LOCAL_DETERMINISTIC_LIMITATION);
    expect(result.text).toContain('cannot compose a free-form answer');
  });

  it('refuses image requests rather than returning an empty extraction', async () => {
    const provider = new LocalDeterministicProvider();

    await expect(
      provider.complete({
        prompt: 'Extract structured invoice data from the image reference: invoices/2026-12-01.jpg.',
      }),
    ).rejects.toBeInstanceOf(AICapabilityUnavailableError);

    await expect(
      provider.complete({ prompt: 'Read the totals from data:image/png;base64,AAAA' }),
    ).rejects.toMatchObject({ capability: 'vision', code: 'AI_CAPABILITY_UNAVAILABLE' });
  });

  it('produces deterministic, normalised embeddings', async () => {
    const provider = new LocalDeterministicProvider();

    const first = await provider.embed('cash sales receipt Cairo');
    const second = await provider.embed('cash sales receipt Cairo');

    expect(first.model).toBe(LOCAL_LEXICAL_EMBEDDING_MODEL);
    expect(first.embedding).toHaveLength(128);
    expect(first.embedding).toEqual(second.embedding);

    const norm = Math.sqrt(first.embedding.reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeCloseTo(1, 4);
  });

  it('returns a zero vector for text with no tokens', async () => {
    const provider = new LocalDeterministicProvider();

    const result = await provider.embed('   ...   ');

    expect(result.embedding).toHaveLength(128);
    expect(result.embedding.every((value) => value === 0)).toBe(true);
  });

  it('classifies from lexical evidence', async () => {
    const provider = new LocalDeterministicProvider();

    const result = await provider.classify({
      text: 'The customer returned two damaged items and asked for a refund.',
      categories: ['refund request', 'stock transfer', 'supplier invoice'],
    });

    expect(result.category).toBe('refund request');
    expect(result.confidence).toBeGreaterThan(0);
  });

  it('reports zero confidence when there is no evidence', async () => {
    const provider = new LocalDeterministicProvider();

    const result = await provider.classify({
      text: 'xyzzy plugh',
      categories: ['refund request', 'stock transfer'],
    });

    expect(result.category).toBe('');
    expect(result.confidence).toBe(0);
  });

  it('rejects an invalid embedding dimension', () => {
    expect(() => new LocalDeterministicProvider({ embeddingDimensions: 0 })).toThrow(/positive integer/);
  });
});
