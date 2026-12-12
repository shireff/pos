import { NextRequest, NextResponse } from 'next/server';
import { assertSalesPermission, getCompanyId } from '../../../../../../../../../lib/sales-permissions';
import { ValidationError, describeIssues } from '../../../../../../../../../lib/errors';
import { getRestaurantDeps } from '../../../../../restaurant.deps';
import { KitchenStateSchema } from '../../../../../restaurant.schemas';
import { handleRestaurantError } from '../../../../../restaurant.errors';
import { serializeTicket } from '../../../../../serialize';

/**
 * Marks where the kitchen has got to with a line.
 *
 * This is what a waiter sets by hand on the floor screen. There is no kitchen
 * printer and no kitchen display in this product yet, so the state is a note the
 * floor shares, not a signal from the kitchen: nobody should read "ready" as
 * proof that a machine told us.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; key: string }> },
): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const { id, key } = await context.params;
    const body: unknown = await request.json();
    const parsed = KitchenStateSchema.safeParse(body);
    if (!parsed.success) throw new ValidationError(describeIssues(parsed.error.issues));

    const ticket = await getRestaurantDeps().kitchen.execute({
      companyId: getCompanyId(request),
      ticketId: id,
      lineKey: key,
      state: parsed.data.state,
    });
    return NextResponse.json({ success: true, data: serializeTicket(ticket) });
  } catch (error) {
    return handleRestaurantError(error, request);
  }
}
