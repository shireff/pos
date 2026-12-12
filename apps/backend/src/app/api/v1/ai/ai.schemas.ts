import { z } from 'zod';

export const AiAssistantQuerySchema = z.object({
  question: z.string().min(1, 'Question is required'),
  branchId: z.string().uuid().optional().nullable(),
});

export const AiInsightFeedbackSchema = z.object({
  action: z.enum(['accept', 'reject', 'modify']),
  modifiedValue: z.string().optional().nullable(),
});

export const AiOcrSchema = z.object({
  fileReference: z.string().min(1, 'File reference is required'),
});

export const AiInsightListQuerySchema = z.object({
  type: z.string().optional(),
  limit: z.number().int().positive().max(100).optional(),
  offset: z.number().int().nonnegative().optional(),
});

/**
 * A recommendation generated on the device by the local model.
 *
 * Generation happens on the device, not here: LocalModelProvider runs through
 * Tauri on desktop and Capacitor on Android, so there is no server-side local
 * model. This endpoint therefore records what a device produced and must never
 * need a paid provider or a key, which is why source is restricted to 'local'
 * rather than accepting the paid router sources the domain type also allows.
 */
export const GeneratedRecommendationSchema = z.object({
  insightType: z.enum([
    'sales_prediction',
    'inventory_prediction',
    'fraud_alert',
    'dead_product',
    'health_score',
    'anomaly',
    'customer_segment',
    'cash_flow_prediction',
    'branch_comparison',
    'supplier_suggestion',
    'dynamic_pricing',
    'assistant_query',
    'ocr_extraction',
    'smart_alert',
    'price_change',
  ]),
  payload: z.string().min(1, 'Payload is required'),
  narrativeText: z.string().min(1, 'Narrative text is required'),
  source: z.literal('local'),
  generatedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
});

export const RecordRecommendationsSchema = z.object({
  recommendations: z.array(GeneratedRecommendationSchema).min(1).max(100),
});
