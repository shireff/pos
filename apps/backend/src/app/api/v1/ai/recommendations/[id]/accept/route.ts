import { NextRequest, NextResponse } from 'next/server';
import { AcceptRecommendationHandler } from '@packages/application-ai-insights';
import { RecommendationNotFoundError } from '@packages/application-ai-insights';
import { MongoAIRecommendationRepository } from '@packages/infrastructure-mongodb';
import { assertAiViewPermission, getActorId, getCompanyId } from '../../../../../../../lib/ai-permissions';
import { getDomainEventPublisher } from '../../../../../../../lib/domain-events';
import { handleApiError } from '../../../../../../../lib/errors';

/**
 * POST /api/v1/ai/recommendations/:id/accept
 *
 * Records that a human accepted an AI recommendation. It does not apply the
 * change the recommendation proposed: the advisory-only contract (BR-AI-001) is
 * that acceptance is a decision, and the downstream command is separate.
 *
 * The handler loads the stored recommendation and enforces the state machine, so
 * an unknown id is a 404 and a recommendation that was never presented is refused
 * rather than accepted. A 409 for the refusal because the request was well formed
 * and the resource exists, it is the resource's state that does not permit it.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    assertAiViewPermission(request);
    const { id } = await params;

    const handler = new AcceptRecommendationHandler(
      new MongoAIRecommendationRepository(),
      await getDomainEventPublisher(),
    );

    const result = await handler.execute({
      companyId: getCompanyId(request),
      recommendationId: id,
      userId: getActorId(request),
    });

    if (!result.success) {
      return NextResponse.json(
        { success: false, error: { code: 'RECOMMENDATION_NOT_ACCEPTABLE', message: result.reason } },
        { status: 409 },
      );
    }

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof RecommendationNotFoundError) {
      return NextResponse.json(
        { success: false, error: { code: 'RECOMMENDATION_NOT_FOUND', message: error.message } },
        { status: 404 },
      );
    }
    return handleApiError(error as unknown, request);
  }
}
