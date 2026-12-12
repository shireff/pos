import { NextRequest, NextResponse } from 'next/server';
import {
  assertSalesPermission,
  getActorId,
  getCompanyId,
} from '../../../../../../../../../lib/sales-permissions';
import { ValidationError, describeIssues } from '../../../../../../../../../lib/errors';
import { getRestaurantDeps } from '../../../../../restaurant.deps';
import { VoidTicketLineSchema } from '../../../../../restaurant.schemas';
import { handleRestaurantError } from '../../../../../restaurant.errors';
import { serializeTicket } from '../../../../../serialize';

/**
 * Voids a line the guests did not have.
 *
 * The line stays on the bill with the reason and the person who gave it, and it
 * is worth nothing from here on: out of the total, out of the sale, out of the
 * ledger, off the receipt.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; key: string }> },
): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const { id, key } = await context.params;
    const body: unknown = await request.json();
    const parsed = VoidTicketLineSchema.safeParse(body);
    if (!parsed.success) throw new ValidationError(describeIssues(parsed.error.issues));

    const ticket = await getRestaurantDeps().voidLine.execute({
      companyId: getCompanyId(request),
      ticketId: id,
      lineKey: key,
      reason: parsed.data.reason,
      voidedByUserId: getActorId(request),
    });
    return NextResponse.json({ success: true, data: serializeTicket(ticket) });
  } catch (error) {
    return handleRestaurantError(error, request);
  }
}
