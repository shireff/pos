import { getBranchId, getCompanyId } from '../../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { RecordSupplierPaymentCommand } from '@packages/application-purchasing';
import { assertSuppliersPermission } from '../../../../../../lib/suppliers-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import {
  MongoSupplierRepository,
  MongoSupplierLedgerEntryRepository,
} from '@packages/infrastructure-mongodb';
import { RecordSupplierPaymentSchema } from '../../suppliers.schemas';
import { getAccountingDeps } from '../../../../../../lib/accounting-deps';
import { LedgerPostingSupplierLedgerRepository } from '../../../../../../lib/accounting-purchase-ledger';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    await assertSuppliersPermission(request, 'purchasing.supplier.manage');
    const companyId = getCompanyId(request);

    const body: unknown = await request.json();
    const parsed = RecordSupplierPaymentSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((e: { message: string }) => e.message).join('; '));
    }

    const data = parsed.data;
    const supplierRepo = new MongoSupplierRepository();
    // A payment leaves one drawer or one bank, so it has to name the branch it left:
    // the session's own branch when the request does not say otherwise.
    const branchId = data.branchId ?? getBranchId(request);
    if (!branchId) {
      throw new ValidationError(
        'A payment has to say which branch it left: the drawer it came out of is a branch account.',
      );
    }

    // The payment posts before the row is written: the supplier's account and the
    // books move together, and a payment whose parts do not add up never reaches
    // either of them.
    const ledgerRepo = new LedgerPostingSupplierLedgerRepository(
      new MongoSupplierLedgerEntryRepository(),
      getAccountingDeps().purchaseLedger,
      0,
      branchId,
      getAccountingDeps().undoPosting,
    );
    const command = new RecordSupplierPaymentCommand(ledgerRepo, supplierRepo);
    const result = await command.execute({
      supplierId: id,
      companyId,
      grossSettledPiasters: data.grossSettledPiasters,
      amountPiasters: data.amountPiasters,
      withheldTaxPiasters: data.withheldTaxPiasters ?? 0,
      discountPiasters: data.discountPiasters ?? 0,
      paymentMethod: data.paymentMethod,
      branchId,
      referenceNumber: data.referenceNumber,
      notes: data.notes,
    });

    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
