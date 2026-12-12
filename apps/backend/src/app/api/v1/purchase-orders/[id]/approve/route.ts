import { getCompanyId } from '../../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { ApprovePurchaseOrderCommand } from '@packages/application-purchasing';
import { assertPurchasingPermission, getActorId } from '../../../../../../lib/purchasing-permissions';
import { handleApiError, NotFoundError } from '../../../../../../lib/errors';
import { MongoPurchaseOrderRepository } from '@packages/infrastructure-mongodb';
import { serializePurchaseOrder } from '../../serialize';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertPurchasingPermission(request, 'purchasing.po.approve');

    const { id } = await context.params;
    const companyId = getCompanyId(request);

    const repo = new MongoPurchaseOrderRepository();
    const po = await repo.findById(id, companyId);
    if (!po) throw new NotFoundError('PurchaseOrder', id);

    const command = new ApprovePurchaseOrderCommand(repo);
    const updated = await command.execute({
      poId: id,
      companyId,
      approvedByUserId: getActorId(request),
    });

    return NextResponse.json({ success: true, data: serializePurchaseOrder(updated) });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
