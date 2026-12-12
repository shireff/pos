import { CORE_ENTRIES } from './entries/core';
import { ERROR_ENTRIES } from './entries/errors';
import { LIFECYCLE_ENTRIES } from './entries/lifecycles';
import { OPERATIONS_ENTRIES } from './entries/operations';
import { OPERATIONAL_ENTRIES } from './entries/operational';
import { PERMISSION_CONFIG_ENTRIES } from './entries/permissions-config';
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
  ...OPERATIONAL_ENTRIES,
  ...PLATFORM_ENTRIES,
  ...ERROR_ENTRIES,
  ...LIFECYCLE_ENTRIES,
  ...PERMISSION_CONFIG_ENTRIES,
];

export function createProductKnowledgeBase(): ProductKnowledgeBase {
  return new ProductKnowledgeBase(PRODUCT_KNOWLEDGE);
}
