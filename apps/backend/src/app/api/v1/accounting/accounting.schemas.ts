import { z } from 'zod';

const piasters = z.number().int().min(1, 'المبلغ لازم يكون بالقرش الصحيح');
const accountType = z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']);

export const CreateAccountSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  nameEn: z.string().nullish(),
  type: accountType,
  parentId: z.string().nullish(),
  role: z.string().nullish(),
});

export const SeedChartSchema = z.object({
  branchId: z.string().min(1),
  branchName: z.string().nullish(),
});

export const VoucherBodySchema = z.object({
  branchId: z.string().min(1),
  amountPiasters: piasters,
  occurredAt: z.string().optional(),
  partyName: z.string().min(1),
  description: z.string().min(1),
  cashAccountId: z.string().nullish(),
  contraAccountId: z.string().nullish(),
  expenseCategoryId: z.string().nullish(),
  /**
   * A payment that is not an expense: rent paid ahead (116) or a deposit paid (117).
   * Sent instead of a category, never with one.
   */
  purpose: z.enum(['prepaid_expense', 'deposit_paid']).nullish(),
  /** The person who authorised it. Defaults to the caller when omitted. */
  approvedByUserId: z.string().min(1).optional(),
});

export const ReverseVoucherSchema = z.object({
  reason: z.string().min(3, 'اكتب سبب العكس'),
});

export const CreateExpenseCategorySchema = z.object({
  name: z.string().min(1),
  nameEn: z.string().nullish(),
  accountId: z.string().min(1),
});
