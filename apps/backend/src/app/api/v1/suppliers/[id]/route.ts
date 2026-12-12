import { getCompanyId } from '../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import {
  ArchiveSupplierCommand,
  GetSupplierQuery,
  UpdateSupplierCommand,
} from '@packages/application-purchasing';
import { assertSuppliersPermission } from '../../../../../lib/suppliers-permissions';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import {
  MongoSupplierRepository,
  MongoSupplierUsageRepository,
  MongoSupplierLedgerEntryRepository,
  MongoSupplierPriceHistoryRepository,
} from '@packages/infrastructure-mongodb';
import { UpdateSupplierSchema } from '../suppliers.schemas';
import { serializeSupplier } from '../serialize';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    await assertSuppliersPermission(request, 'purchasing.supplier.view');
    const companyId = getCompanyId(request);

    const repo = new MongoSupplierRepository();
    const ledgerRepo = new MongoSupplierLedgerEntryRepository();
    const priceHistoryRepo = new MongoSupplierPriceHistoryRepository();

    const query = new GetSupplierQuery(repo, ledgerRepo, priceHistoryRepo);
    const result = await query.execute({
      companyId,
      supplierId: id,
    });

    // The profile screen reads one object with the supplier's own fields at the
    // top and its recent history beside them, so the supplier is flattened here
    // rather than nested under `supplier`.
    return NextResponse.json({
      success: true,
      data: {
        ...serializeSupplier(result.supplier),
        recentLedgerEntries: result.recentLedgerEntries,
        recentPriceHistory: result.recentPriceHistory,
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    await assertSuppliersPermission(request, 'purchasing.supplier.manage');
    const companyId = getCompanyId(request);

    const body: unknown = await request.json();
    const parsed = UpdateSupplierSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((e: { message: string }) => e.message).join('; '));
    }

    const repo = new MongoSupplierRepository();
    const command = new UpdateSupplierCommand(repo);
    const supplier = await command.execute({
      supplierId: id,
      companyId,
      ...parsed.data,
    });

    return NextResponse.json({ success: true, data: serializeSupplier(supplier) });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

/**
 * Deletes a supplier, or archives it when a purchase already names it.
 *
 * The response says which happened, because the two are not the same thing to
 * the person who pressed the button: `deleted` means the record is gone, and
 * `archived` means the vendor left the list while the purchases that name it
 * still read.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    await assertSuppliersPermission(request, 'purchasing.supplier.manage');
    const companyId = getCompanyId(request);

    const repo = new MongoSupplierRepository();
    const usage = new MongoSupplierUsageRepository();
    const command = new ArchiveSupplierCommand(repo, usage);
    const result = await command.execute({
      supplierId: id,
      companyId,
    });

    return NextResponse.json({
      success: true,
      data: {
        outcome: result.outcome,
        supplier: result.supplier ? serializeSupplier(result.supplier) : null,
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
