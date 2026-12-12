import { getCompanyId } from '../../../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '../../../../../../../lib/errors';
import { assertInventoryPermission } from '../../../../../../../lib/inventory-permissions';
import { SubmitTransferForApprovalCommand } from '@packages/application-inventory';
import { MongoStockTransferRepository } from '@packages/infrastructure-mongodb';

const transferRepo = new MongoStockTransferRepository();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertInventoryPermission(request, 'inventory.transfer.create');

    const { id } = await context.params;
    const command = new SubmitTransferForApprovalCommand(transferRepo);
    const result = await command.execute({ companyId: getCompanyId(request), transferId: id });

    return NextResponse.json({ success: true, data: result }, { status: 200 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
