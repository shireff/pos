import { NextRequest, NextResponse } from 'next/server';
import { RecordRecommendationsHandler } from '@packages/application-ai-insights';
import { AIRecommendation } from '@packages/domain-ai-insights';
import { MongoAIRecommendationRepository } from '@packages/infrastructure-mongodb';
import { RecordRecommendationsSchema } from '../ai.schemas';
import { assertAiViewPermission, getCompanyId } from '../../../../../lib/ai-permissions';
import { getDomainEventPublisher } from '../../../../../lib/domain-events';
import { handleApiError, ValidationError } from '../../../../../lib/errors';

/**
 * POST /api/v1/ai/recommendations
 *
 * Records recommendations a device generated with its local model.
 *
 * Generation is deliberately not here. LocalModelProvider runs through Tauri on
 * desktop and Capacitor on Android, so there is no server-side local model and
 * this route cannot produce a recommendation without a paid provider, which the
 * project does not allow. The device generates and posts; this persists and
 * publishes AIRecommendationGenerated for each one, through the same handler the
 * rest of the system uses so the record and the event cannot diverge.
 *
 * The company always comes from the authenticated context, never from the body:
 * a client cannot write a recommendation into another tenant.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    assertAiViewPermission(request);

    const body: unknown = await request.json();
    const parsed = RecordRecommendationsSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }

    const companyId = getCompanyId(request);
    const recommendations = parsed.data.recommendations.map((item) =>
      AIRecommendation.create({
        companyId,
        insightType: item.insightType,
        payload: item.payload,
        narrativeText: item.narrativeText,
        source: item.source,
        generatedAt: item.generatedAt,
        expiresAt: item.expiresAt,
      }),
    );

    const handler = new RecordRecommendationsHandler(
      new MongoAIRecommendationRepository(),
      await getDomainEventPublisher(),
    );

    const result = await handler.execute({ companyId, recommendations });
    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
