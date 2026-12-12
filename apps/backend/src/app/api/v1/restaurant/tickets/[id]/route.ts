import { NextRequest, NextResponse } from 'next/server';
import { assertSalesPermission, getCompanyId } from '../../../../../../lib/sales-permissions';
import { getRestaurantDeps } from '../../restaurant.deps';
import { handleRestaurantError } from '../../restaurant.errors';
import { serializeTicket } from '../../serialize';

/** One ticket: the bill the waiter is carrying to the table, and its voided lines. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.view');
    const { id } = await context.params;
    const ticket = await getRestaurantDeps().ticket.execute({
      companyId: getCompanyId(request),
      ticketId: id,
    });
    return NextResponse.json({ success: true, data: serializeTicket(ticket) });
  } catch (error) {
    return handleRestaurantError(error, request);
  }
}
