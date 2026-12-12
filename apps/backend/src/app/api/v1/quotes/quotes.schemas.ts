import { z } from 'zod';
import { QuantitySchema } from '../../../../lib/quantity.schema';

export const CreateQuoteLineSchema = z.object({
  productVariantId: z.string().min(1),
  productId: z.string().min(1),
  description: z.string().min(1),
  quantity: QuantitySchema,
  unitPricePiasters: z.number().int().nonnegative(),
  discountAmountPiasters: z.number().int().nonnegative().default(0),
});

export const CreateQuoteSchema = z.object({
  branchId: z.string().min(1),
  customerId: z.string().min(1).optional().nullable(),
  customerName: z.string().min(1).optional().nullable(),
  validUntil: z.string().datetime(),
  notes: z.string().optional().nullable(),
  lines: z.array(CreateQuoteLineSchema).min(1),
});

/**
 * Converting a quote takes payment: a quote is a price offered, a sale is money
 * taken, and the conversion is where the two meet.
 */
export const ConvertQuoteSchema = z.object({
  warehouseId: z.string().min(1).optional(),
  shiftSessionId: z.string().min(1).optional().nullable(),
  payments: z
    .array(
      z.object({
        tenderType: z.enum([
          'cash',
          'card',
          'vodafone_cash',
          'orange_cash',
          'etisalat_cash',
          'we_pay',
          'instapay',
          'bank_transfer',
          'customer_credit',
          'store_credit',
        ]),
        amountPiasters: z.number().int().positive(),
        providerReference: z.string().min(1).optional().nullable(),
      }),
    )
    .min(1),
});
