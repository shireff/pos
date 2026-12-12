import { NextRequest, NextResponse } from 'next/server';
import { handleApiError, NotFoundError } from '../../../../../lib/errors';
import { assertInventoryPermission } from '../../../../../lib/inventory-permissions';
import { getCompanyId } from '../../../../../lib/auth';
import { MongoWarehouseRepository } from '@packages/infrastructure-mongodb';
import { serializeWarehouse } from '../serialize';

const repo = new MongoWarehouseRepository();

/**
 * PATCH /api/v1/warehouses/:id — rename a warehouse, change its address or its
 * manager.
 *
 * The warehouse was loaded by id alone, so a user of any tenant holding
 * `inventory.batch.manage` could rename another company's warehouse by sending
 * its id: the id was the only thing standing between two tenants. The company
 * now comes from the verified token and a warehouse that belongs to a different
 * company answers 404, the same answer as one that does not exist — a 403 here
 * would confirm the id belongs to somebody.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertInventoryPermission(request, 'inventory.batch.manage');

    const { id } = await context.params;
    const companyId = getCompanyId(request);
    const body = await request.json();

    const warehouse = await repo.findById(id);
    if (!warehouse || warehouse.isDeleted || warehouse.companyId !== companyId) {
      throw new NotFoundError('warehouse', id);
    }

    if (body.name) warehouse.rename(body.name);
    if (body.address !== undefined) warehouse.updateAddress(body.address);
    if (body.managerId !== undefined) warehouse.updateManager(body.managerId);

    await repo.save(warehouse);

    return NextResponse.json({ success: true, data: serializeWarehouse(warehouse) }, { status: 200 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
