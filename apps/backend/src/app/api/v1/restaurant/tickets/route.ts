import { NextRequest, NextResponse } from 'next/server';
import {
  assertSalesPermission,
  getActorId,
  getCompanyId,
} from '../../../../../lib/sales-permissions';
import { ValidationError, describeIssues } from '../../../../../lib/errors';
import { getRestaurantDeps } from '../restaurant.deps';
import { OpenTicketSchema } from '../restaurant.schemas';
import { handleRestaurantError } from '../restaurant.errors';
import { serializeTicket } from '../serialize';

/**
 * Seats guests and opens their bill.
 *
 * The response is a ticket, not a sale: no invoice number, no stock moved, no
 * ledger entry. That is the whole point of the route existing separately from
 * POST /api/v1/orders.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const body: unknown = await request.json();
    const parsed = OpenTicketSchema.safeParse(body);
    if (!parsed.success) throw new ValidationError(describeIssues(parsed.error.issues));

    const ticket = await getRestaurantDeps().openTicket.execute({
      companyId: getCompanyId(request),
      cashierId: getActorId(request),
      tableId: parsed.data.tableId,
      guests: parsed.data.guests ?? null,
      shiftSessionId: parsed.data.shiftSessionId ?? null,
    });
    return NextResponse.json({ success: true, data: serializeTicket(ticket) }, { status: 201 });
  } catch (error) {
    return handleRestaurantError(error, request);
  }
}
