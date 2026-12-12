import { describe, it, expect } from 'vitest';
import { createProductKnowledgeBase } from '../product-knowledge';

const knowledgeBase = createProductKnowledgeBase();

/**
 * An error code is an identifier, not a phrase. Someone who types it is naming
 * the topic they want, so the matcher resolves it before any phrase or token
 * scoring can pull in a neighbouring topic that happens to share its words.
 */
describe('error codes resolve as identifiers', () => {
  // Every code in docs/Error_Catalog.md, one topic each.
  const CODES_WITH_TOPICS = [
    'UNAUTHENTICATED',
    'REFRESH_TOKEN_REUSE_DETECTED',
    'OFFLINE_AUTH_NO_PRIOR_LOGIN',
    'SESSION_TIMEOUT_OFFLINE',
    'PERMISSION_DENIED',
    'PLATFORM_ADMIN_TOKEN_REJECTED',
    'LICENSE_EXPIRED',
    'TRIAL_EXPIRED',
    'ACCOUNT_SUSPENDED',
    'SUBSCRIPTION_UPGRADE_NOT_OWNER',
    'VALIDATION_ERROR',
    'BUSINESS_RULE_VIOLATION',
    'STOCK_INSUFFICIENT',
    'DISCOUNT_EXCEEDS_SUBTOTAL',
    'APPROVAL_REQUIRED',
    'NOT_FOUND',
    'CONFLICT',
    'SYNC_CONFLICT_PENDING',
    'RATE_LIMITED',
    'INTERNAL_ERROR',
    'AI_PROVIDER_UNAVAILABLE',
    'AI_SCHEMA_VALIDATION_FAILED',
    'AI_RESPONSE_DEGRADED',
    'AI_RECOMMENDATION_AUTO_APPLY_BLOCKED',
    'PRINTER_UNAVAILABLE',
    'SCANNER_MISREAD',
    'DRAWER_OPEN_FAILED',
    'SCALE_UNSTABLE_OR_DISCONNECTED',
    'BACKUP_INTEGRITY_CHECK_FAILED',
    'RESTORE_REQUIRES_CONFIRMATION',
  ];

  it.each(CODES_WITH_TOPICS)('%s on its own resolves to its own topic', (code) => {
    const answer = knowledgeBase.answer(code);

    expect(answer.matched).toBe(true);
    expect(answer.area).toBe('errors');
    expect(answer.reference).toContain('Error_Catalog.md');
    expect(answer.confidence).toBe(1);
  });

  it.each(CODES_WITH_TOPICS)('%s inside a longer sentence resolves the same way', (code) => {
    const answer = knowledgeBase.answer(
      `The screen keeps showing ${code} and I do not know what to do about it.`,
    );

    expect(answer.matched).toBe(true);
    expect(answer.area).toBe('errors');
    expect(answer.topicId).toBe(knowledgeBase.answer(code).topicId);
  });

  it('does not let a lowercase word hijack a question that merely mentions it', () => {
    const answer = knowledgeBase.answer('how do I resolve a sync conflict between two devices');

    expect(answer.topicId).toBe('sync.conflict');
  });
});
