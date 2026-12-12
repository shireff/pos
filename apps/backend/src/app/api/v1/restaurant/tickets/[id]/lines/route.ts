import { NextRequest, NextResponse } from 'next/server';
import { assertSalesPermission, getCompanyId } from '../../../../../../../lib/sales-permissions';
import { ValidationError, describeIssues } from '../../../../../../../lib/errors';
import { getRestaurantDeps } from '../../../restaurant.deps';
import { AddTicketLineSchema } from '../../../restaurant.schemas';
import { handleRestaurantError } from '../../../restaurant.errors';
import { serializeTicket } from '../../../serialize';

/** Rings a dish onto the table's bill. Nothing is charged until the ticket closes. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const { id } = await context.params;
    const body: unknown = await request.json();
    const parsed = AddTicketLineSchema.safeParse(body);
    if (!parsed.success) throw new ValidationError(describeIssues(parsed.error.issues));

    const ticket = await getRestaurantDeps().addLine.execute({
      companyId: getCompanyId(request),
      ticketId: id,
      line: {
        productId: parsed.data.productId,
        productVariantId: parsed.data.productVariantId,
        name: parsed.data.name,
        unitPricePiasters: parsed.data.unitPricePiasters,
        quantity: parsed.data.quantity,
        discountPiasters: parsed.data.discountPiasters,
      },
    });
    return NextResponse.json({ success: true, data: serializeTicket(ticket) }, { status: 201 });
  } catch (error) {
    return handleRestaurantError(error, request);
  }
}
