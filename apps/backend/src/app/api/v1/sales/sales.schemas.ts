import { z } from 'zod';
import { OptionalQuantitySchema, QuantitySchema } from '../../../../lib/quantity.schema';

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

export const CreateSaleLineSchema = z.object({
  productVariantId: z.string().min(1),
  productId: z.string().min(1),
  batchId: z.string().min(1).optional().nullable(),
  isBundle: z.boolean().optional(),
  quantity: QuantitySchema,
  unitPricePiasters: z.number().int().nonnegative(),
  discountAmountPiasters: z.number().int().nonnegative().optional(),
  taxAmountPiasters: z.number().int().nonnegative().optional(),
  costSnapshotPiasters: z.number().int().nonnegative().optional(),
  /** The shelf price, when the cashier changed it. */
  originalUnitPricePiasters: z.number().int().nonnegative().optional(),
  /** The scanned quantity, when the cashier changed it. */
  originalQuantity: OptionalQuantitySchema,
  overrideReason: z.string().min(1).optional().nullable(),
});

export const CreateSalePaymentSchema = z.object({
  tenderType: TenderTypeEnum,
  amountPiasters: z.number().int().positive(),
  providerReference: z.string().min(1).optional().nullable(),
});

export const CreateSaleSchema = z.object({
  companyId: z.string().min(1).optional(),
  branchId: z.string().min(1),
  cashierId: z.string().min(1).optional(),
  warehouseId: z.string().min(1).optional(),
  clientTxnId: z.string().min(1),
  customerId: z.string().min(1).optional().nullable(),
  /**
   * How the document is issued. Absent means a simplified (B2C) invoice; a
   * standard one names the buyer and is refused when the customer record does
   * not identify them well enough for the market's rule.
   */
  invoiceKind: z.enum(['standard', 'simplified']).optional(),
  shiftSessionId: z.string().min(1).optional().nullable(),
  discountRuleIds: z.array(z.string().min(1)).optional(),
  couponCode: z.string().min(1).optional().nullable(),
  /** Manager who approved a sale beyond the customer's credit limit. */
  creditApprovedByUserId: z.string().min(1).optional().nullable(),
  lines: z.array(CreateSaleLineSchema).min(1),
  payments: z.array(CreateSalePaymentSchema).min(1),
});

export const ProcessReturnLineSchema = z.object({
  orderLineId: z.string().min(1),
  batchId: z.string().min(1).optional().nullable(),
  returnQuantity: QuantitySchema,
});

/**
 * A return names the lines coming back and how many units of each. The refund
 * amount is derived from the sale, and the approval threshold comes from the
 * company's settings, so neither is accepted here.
 */
export const ProcessReturnSchema = z.object({
  returnedByUserId: z.string().min(1).optional(),
  reason: z.string().min(5),
  warehouseId: z.string().min(1).optional(),
  refundMethod: TenderTypeEnum.or(z.literal('store_credit')).optional(),
  lines: z.array(ProcessReturnLineSchema).min(1),
});

export const VoidSaleSchema = z.object({
  voidedByUserId: z.string().min(1).optional(),
  reason: z.string().min(5),
  currentShiftSessionId: z.string().min(1).optional().nullable(),
  warehouseId: z.string().min(1).optional(),
});

export const OpenShiftSchema = z.object({
  companyId: z.string().min(1).optional(),
  branchId: z.string().min(1),
  cashierId: z.string().min(1).optional(),
  openingCashPiasters: z.number().int().nonnegative(),
});

export const CloseShiftSchema = z.object({
  shiftSessionId: z.string().min(1),
  closingCashPiasters: z.number().int().nonnegative(),
});

export const OpenDrawerSchema = z.object({
  companyId: z.string().min(1).optional(),
  branchId: z.string().min(1),
  cashierId: z.string().min(1).optional(),
});
