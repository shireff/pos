import { NextRequest, NextResponse } from 'next/server';
import { assertSalesPermission, getCompanyId } from '../../../../../../lib/sales-permissions';
import { ValidationError, describeIssues } from '../../../../../../lib/errors';
import { getRestaurantDeps } from '../../restaurant.deps';
import { UpdateTableSchema } from '../../restaurant.schemas';
import { handleRestaurantError } from '../../restaurant.errors';
import { serializeTable } from '../../serialize';

/** Renames a table, changes how many it seats, or takes it out of service. */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const { id } = await context.params;
    const body: unknown = await request.json();
    const parsed = UpdateTableSchema.safeParse(body);
    if (!parsed.success) throw new ValidationError(describeIssues(parsed.error.issues));

    const table = await getRestaurantDeps().updateTable.execute({
      companyId: getCompanyId(request),
      tableId: id,
      ...parsed.data,
    });
    return NextResponse.json({ success: true, data: serializeTable(table) });
  } catch (error) {
    return handleRestaurantError(error, request);
  }
}
