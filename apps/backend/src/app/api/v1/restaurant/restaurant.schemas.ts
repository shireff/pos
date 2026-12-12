import { z } from 'zod';

const TenderTypeEnum = z.enum([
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
]);

export const CreateTableSchema = z.object({
  branchId: z.string().min(1),
  name: z.string().min(1).max(40),
  seats: z.number().int().min(1).max(40).optional(),
  zone: z.string().max(40).optional().nullable(),
});

export const UpdateTableSchema = z.object({
  name: z.string().min(1).max(40).optional(),
  seats: z.number().int().min(1).max(40).optional(),
  zone: z.string().max(40).optional().nullable(),
  isActive: z.boolean().optional(),
});

export const OpenTicketSchema = z.object({
  tableId: z.string().min(1),
  guests: z.number().int().min(1).max(100).optional().nullable(),
  shiftSessionId: z.string().min(1).optional().nullable(),
});

export const AddTicketLineSchema = z.object({
  productId: z.string().min(1),
  productVariantId: z.string().min(1),
  /** The name the menu shows; printed on the bill if the table closes. */
  name: z.string().min(1),
  unitPricePiasters: z.number().int().nonnegative(),
  quantity: z.number().int().min(1).optional(),
  discountPiasters: z.number().int().nonnegative().optional(),
});

export const VoidTicketLineSchema = z.object({
  /** Required: a void with no reason is a bill the owner cannot read. */
  reason: z.string().min(1).max(200),
});

export const KitchenStateSchema = z.object({
  state: z.enum(['new', 'ready']),
});

export const CloseTicketSchema = z.object({
  payments: z
    .array(
      z.object({
        tenderType: TenderTypeEnum,
        amountPiasters: z.number().int().positive(),
      }),
    )
    .default([]),
  customerId: z.string().min(1).optional().nullable(),
  invoiceKind: z.enum(['standard', 'simplified']).optional(),
  /** From the till's counter, so a retried close cannot sell the table twice. */
  clientTxnId: z.string().min(1).optional(),
});
