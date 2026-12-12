import { getCompanyId } from '../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '../../../../lib/errors';
import { assertInventoryPermission } from '../../../../lib/inventory-permissions';
import { MongoWarehouseRepository } from '@packages/infrastructure-mongodb';
import { serializeWarehouse } from './serialize';

const repo = new MongoWarehouseRepository();

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertInventoryPermission(request, 'inventory.view');

    // The company comes from the verified token. Reading it from `request.auth`
    // returned undefined for every caller, so the list was always empty and the
    // till had no warehouse to stock or sell from.
    const companyId = getCompanyId(request);
    const warehouses = await repo.findByCompany(companyId);

    return NextResponse.json(
      { success: true, data: warehouses.map(serializeWarehouse) },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertInventoryPermission(request, 'inventory.batch.manage');

    const body = await request.json();
    const companyId = getCompanyId(request);

    const { Warehouse } = await import('@packages/domain-inventory');
    const warehouse = Warehouse.create({
      companyId,
      name: body.name,
      address: body.address ?? null,
      isDefault: body.isDefault ?? false,
      isActive: body.isActive ?? true,
      managerId: body.managerId ?? null,
    });

    await repo.save(warehouse);

    return NextResponse.json({ success: true, data: serializeWarehouse(warehouse) }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
