import { NextRequest, NextResponse } from 'next/server';
import { InvoiceDeliveryNote } from '@packages/application-sales';
import { MongoDeliveryNoteRepository } from '@packages/infrastructure-mongodb';
import { getCompanyId } from '../../../../../../lib/auth';
import { assertSalesPermission } from '../../../../../../lib/sales-permissions';
import { deliveryChartReader, deliveryNoteCommit } from '../../../../../../lib/delivery-note-deps';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';

/**
 * POST /api/v1/delivery-notes/[id]/invoice — the invoice catches up.
 *
 * The cost is the note's own, so 118 empties exactly as far as the delivery
 * filled it; the caller supplies only the net and the tax of the sale.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const { id } = await params;

    const body = (await request.json()) as { orderId?: string; netPiasters?: number; taxPiasters?: number };
    if (!body.orderId) throw new ValidationError('An invoice names the sale that bills it (orderId)');
    if (typeof body.netPiasters !== 'number' || body.netPiasters < 0) {
      throw new ValidationError('netPiasters must be zero or more');
    }
    if (typeof body.taxPiasters !== 'number' || body.taxPiasters < 0) {
      throw new ValidationError('taxPiasters must be zero or more');
    }

    const note = await new InvoiceDeliveryNote(
      new MongoDeliveryNoteRepository(),
      deliveryChartReader(),
      deliveryNoteCommit(),
    ).execute({
      companyId: getCompanyId(request),
      deliveryNoteId: id,
      orderId: body.orderId,
      netPiasters: body.netPiasters,
      taxPiasters: body.taxPiasters,
    });

    return NextResponse.json({ success: true, data: note });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
