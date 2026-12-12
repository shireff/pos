import { NextRequest, NextResponse } from 'next/server';
import { IssueDeliveryNote } from '@packages/application-sales';
import { MongoDeliveryNoteRepository } from '@packages/infrastructure-mongodb';
import { getCompanyId } from '../../../../../../lib/auth';
import { assertSalesPermission } from '../../../../../../lib/sales-permissions';
import { deliveryChartReader, deliveryNoteCommit } from '../../../../../../lib/delivery-note-deps';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';

/**
 * POST /api/v1/delivery-notes/[id]/issue — the goods leave.
 *
 * The body carries what each line cost, because that is the number the delivery
 * posts out of stock and the number the invoice will later clear. The entry, the
 * movement and the note are written together by the commit.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const { id } = await params;

    const body = (await request.json().catch(() => ({}))) as { costByVariant?: Record<string, number> };
    const costByVariant = body.costByVariant ?? {};
    for (const [variantId, cost] of Object.entries(costByVariant)) {
      if (typeof cost !== 'number' || cost <= 0) {
        throw new ValidationError(`costByVariant.${variantId}: the cost of a line must be more than zero`);
      }
    }

    const note = await new IssueDeliveryNote(
      new MongoDeliveryNoteRepository(),
      deliveryChartReader(),
      deliveryNoteCommit(),
    ).execute({ companyId: getCompanyId(request), deliveryNoteId: id, costByVariant });

    return NextResponse.json({ success: true, data: note });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
