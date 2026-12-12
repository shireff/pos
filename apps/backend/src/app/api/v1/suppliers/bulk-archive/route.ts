import { getCompanyId } from '../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { BulkArchiveSuppliersCommand } from '@packages/application-purchasing';
import { assertSuppliersPermission } from '../../../../../lib/suppliers-permissions';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import {
  MongoSupplierRepository,
  MongoSupplierUsageRepository,
} from '@packages/infrastructure-mongodb';
import { BulkArchiveSuppliersSchema } from '../suppliers.schemas';

/**
 * Deletes several suppliers in one request.
 *
 * It goes through the same command a single delete uses, so the cash supplier is
 * refused here for the same reason it is refused there. The refusal is reported
 * per id rather than swallowed: a bulk delete that quietly skipped one of its
 * targets is how a shop comes to believe it removed something it did not.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSuppliersPermission(request, 'purchasing.supplier.manage');

    const body: unknown = await request.json();
    const parsed = BulkArchiveSuppliersSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((e: { message: string }) => e.message).join('; '));
    }

    const repo = new MongoSupplierRepository();
    const usage = new MongoSupplierUsageRepository();
    const command = new BulkArchiveSuppliersCommand(repo, usage);
    const results = await command.execute({
      companyId: getCompanyId(request),
      supplierIds: parsed.data.supplierIds,
    });

    return NextResponse.json({ success: true, data: results });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
