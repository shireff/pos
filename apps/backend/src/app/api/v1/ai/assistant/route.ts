import { NextRequest, NextResponse } from 'next/server';
import { AiAssistantQuerySchema } from '../ai.schemas';
import { assertAiAssistantPermission } from '../../../../../lib/ai-permissions';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import { createProductKnowledgeBase } from '@packages/application-assistant-knowledge';

const knowledgeBase = createProductKnowledgeBase();

/**
 * The in-app assistant answers from the product knowledge base.
 *
 * It is deterministic and offline: it never calls a model, never leaves the
 * device and never guesses. A question it does not cover gets an explicit
 * "not covered" answer with the closest topics, because a confident wrong
 * answer about a refund rule or a tax rate is worse than admitting the gap.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    assertAiAssistantPermission(request);

    const body: unknown = await request.json();
    const parsed = AiAssistantQuerySchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }
    const data = parsed.data;

    const answer = knowledgeBase.answer(data.question);

    return NextResponse.json({
      success: true,
      data: {
        id: crypto.randomUUID(),
        answer: answer.answer,
        source: 'local',
        timestamp: new Date().toISOString(),
        matched: answer.matched,
        confidence: answer.confidence,
        topic: answer.topicId
          ? { id: answer.topicId, title: answer.topicTitle, area: answer.area }
          : null,
        reference: answer.reference,
        suggestions: answer.suggestions,
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
