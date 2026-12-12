/**
 * TenderType enumerates all supported payment methods at point of sale.
 */
export type TenderType =
  | 'cash'
  | 'card'
  | 'vodafone_cash'
  | 'orange_cash'
  | 'etisalat_cash'
  | 'we_pay'
  | 'instapay'
  | 'bank_transfer'
  | 'customer_credit'
  | 'store_credit';

export type OrderStatus =
  | 'pending'
  | 'completed'
  | 'partially_returned'
  | 'fully_returned'
  | 'voided';

export type ReturnStatus = 'pending_approval' | 'approved' | 'rejected';

export type RefundMethod = TenderType | 'store_credit';

export type ShiftStatus = 'open' | 'closed';

export type PaymentTransactionStatus = 'pending' | 'completed' | 'failed' | 'refunded' | 'partially_refunded';

export { SplitTender, type TenderInput } from './split-tender.vo';
export {
  TENDER_ORDER,
  TENDER_TYPES,
  DEFAULT_TENDERS,
  DEFAULT_ENABLED_TENDER_TYPES,
  isTenderType,
  normalizeTenderTypes,
  enabledTendersFrom,
  resolveEnabledTenderTypes,
} from './enabled-tender-types';
