import { NextRequest, NextResponse } from 'next/server';
import {
  assertSalesPermission,
  getActorId,
  getCompanyId,
} from '../../../../../lib/sales-permissions';
import { resolvePrimaryBranch } from '../../../../../lib/branch-context';
import { ValidationError, describeIssues } from '../../../../../lib/errors';
import { getRestaurantDeps } from '../restaurant.deps';
import { CreateTableSchema } from '../restaurant.schemas';
import { handleRestaurantError } from '../restaurant.errors';
import { serializeTable, serializeTicket } from '../serialize';

/**
 * The floor.
 *
 * One request answers what the host stand needs: every table of the branch, and
 * the ticket on each one. A screen that asked for the tables and then for each
 * ticket would show a floor that is already out of date by the time it paints,
 * and a waiter would seat guests at a table another waiter just took.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.view');
    const companyId = getCompanyId(request);
    const url = new URL(request.url);
    const branchId =
      url.searchParams.get('branchId') ??
      (await resolvePrimaryBranch(getActorId(request), companyId))?.branchId;
    if (!branchId) {
      throw new ValidationError('branchId: the session names no branch to read the floor of');
    }

    const floor = await getRestaurantDeps().floor.execute({ companyId, branchId });
    return NextResponse.json({
      success: true,
      data: {
        branchId,
        tables: floor.map((slot) => ({
          table: serializeTable(slot.table),
          ticket: slot.ticket ? serializeTicket(slot.ticket) : null,
        })),
      },
    });
  } catch (error) {
    return handleRestaurantError(error, request);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const body: unknown = await request.json();
    const parsed = CreateTableSchema.safeParse(body);
    if (!parsed.success) throw new ValidationError(describeIssues(parsed.error.issues));

    const table = await getRestaurantDeps().createTable.execute({
      companyId: getCompanyId(request),
      branchId: parsed.data.branchId,
      name: parsed.data.name,
      seats: parsed.data.seats,
      zone: parsed.data.zone ?? null,
    });
    return NextResponse.json({ success: true, data: serializeTable(table) }, { status: 201 });
  } catch (error) {
    return handleRestaurantError(error, request);
  }
}
