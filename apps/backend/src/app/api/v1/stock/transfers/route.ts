import { getActorId, getCompanyId } from '../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '../../../../../lib/errors';
import { assertInventoryPermission } from '../../../../../lib/inventory-permissions';
import { TransferStockCommand } from '@packages/application-inventory';
import {
  MongoStockMovementEventRepository,
  MongoStockItemRepository,
  MongoWarehouseRepository,
  MongoStockTransferRepository,
} from '@packages/infrastructure-mongodb';

const transferRepo = new MongoStockTransferRepository();
const warehouseRepo = new MongoWarehouseRepository();
const movementRepo = new MongoStockMovementEventRepository();
const stockItemRepo = new MongoStockItemRepository();

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertInventoryPermission(request, 'inventory.transfer.create');

    const body = await request.json();
    const command = new TransferStockCommand(
      transferRepo,
      warehouseRepo,
      movementRepo,
      stockItemRepo,
    );
    const result = await command.execute({
      companyId: getCompanyId(request),
      fromWarehouseId: body.fromWarehouseId,
      toWarehouseId: body.toWarehouseId,
      // The requester is the verified caller. The body used to name it, and
      // fell back to a hardcoded 'user-1' when it did not, so every transfer
      // from a client that omitted the field was signed by a user that may not
      // exist.
      requestedByUserId: getActorId(request),
      lines: body.lines,
      notes: body.notes,
    });

    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertInventoryPermission(request, 'inventory.view');

    const url = new URL(request.url);
    const warehouseId = url.searchParams.get('warehouseId') ?? undefined;

    const companyId = getCompanyId(request);
    const items = await transferRepo.findByWarehouse(warehouseId ?? '');

    // The repository query is by warehouse only, so a warehouse id from another
    // tenant returned that tenant's transfers. The list is filtered to the
    // caller's company here; the query itself is left alone so the desktop's
    // existing behaviour (an empty list when no warehouse is named) is kept.
    return NextResponse.json(
      { success: true, data: items.filter((item) => item.companyId === companyId) },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
