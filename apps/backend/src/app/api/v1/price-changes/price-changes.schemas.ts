import { z } from 'zod';

export const RequestPriceChangeSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().optional().nullable(),
  oldPricePiasters: z.number().int().nonnegative(),
  newPricePiasters: z.number().int().positive(),
  notes: z.string().optional().nullable(),
  autoApproveThresholdPiasters: z.number().int().nonnegative().default(0),
});

export const ApprovePriceChangeSchema = z.object({
  id: z.string().min(1),
});

export const RejectPriceChangeSchema = z.object({
  id: z.string().min(1),
});

/** Query for the price-change list (API.md §4.7). */
export const ListPriceChangesQuerySchema = z.object({
  status: z.enum(['pending_approval', 'approved', 'rejected']).optional(),
  productId: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().max(200).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});
