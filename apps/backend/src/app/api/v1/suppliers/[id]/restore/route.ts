import { getCompanyId } from '../../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { RestoreSupplierCommand } from '@packages/application-purchasing';
import { assertSuppliersPermission } from '../../../../../../lib/suppliers-permissions';
import { handleApiError } from '../../../../../../lib/errors';
import { MongoSupplierRepository } from '@packages/infrastructure-mongodb';
import { serializeSupplier } from '../../serialize';

/**
 * Puts an archived supplier back in the list.
 *
 * Archiving is what deleting does to a supplier a purchase names, so the way back
 * is part of deleting: without it, the vendor a shop stopped buying from would
 * have to be entered a second time, and its purchases would still point at the
 * record the shop can no longer see.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    await assertSuppliersPermission(request, 'purchasing.supplier.manage');

    const repo = new MongoSupplierRepository();
    const command = new RestoreSupplierCommand(repo);
    const supplier = await command.execute({
      supplierId: id,
      companyId: getCompanyId(request),
    });

    return NextResponse.json({ success: true, data: serializeSupplier(supplier) });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
