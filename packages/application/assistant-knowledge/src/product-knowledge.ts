import { CORE_ENTRIES } from './entries/core';
import { OPERATIONS_ENTRIES } from './entries/operations';
import { PLATFORM_ENTRIES } from './entries/platform';
import { SELLING_ENTRIES } from './entries/selling';
import { ProductKnowledgeBase } from './knowledge-base';
import type { KnowledgeEntry } from './types';

/**
 * Every answer the in-app assistant can give, derived from the project's own
 * documentation (PRD, Business_Rules, Error_Catalog, Reports, Notifications,
 * Hardware, Sync Architecture, Security, State_Machines, Permission_Matrix and
 * the phase plans), never from general retail knowledge.
 */
export const PRODUCT_KNOWLEDGE: readonly KnowledgeEntry[] = [
  ...CORE_ENTRIES,
  ...SELLING_ENTRIES,
  ...OPERATIONS_ENTRIES,
  ...PLATFORM_ENTRIES,
];

export function createProductKnowledgeBase(): ProductKnowledgeBase {
  return new ProductKnowledgeBase(PRODUCT_KNOWLEDGE);
}
