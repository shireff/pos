import { getBranchId, getCompanyId } from '../../../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { ApplySupplierCreditNoteCommand } from '@packages/application-purchasing';
import { assertSuppliersPermission } from '../../../../../../lib/suppliers-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import {
  MongoSupplierRepository,
  MongoSupplierLedgerEntryRepository,
} from '@packages/infrastructure-mongodb';
import { ApplySupplierCreditNoteSchema } from '../../suppliers.schemas';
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
    const parsed = ApplySupplierCreditNoteSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((e: { message: string }) => e.message).join('; '));
    }

    const data = parsed.data;
    const supplierRepo = new MongoSupplierRepository();
    // A credit note is goods going back to the supplier, so it posts the return
    // before the subledger row is written: the supplier's balance and the books
    // move together or not at all.
    const ledgerRepo = new LedgerPostingSupplierLedgerRepository(
      new MongoSupplierLedgerEntryRepository(),
      getAccountingDeps().purchaseLedger,
      data.taxAmountPiasters ?? 0,
      data.branchId ?? getBranchId(request),
      getAccountingDeps().undoPosting,
    );
    const command = new ApplySupplierCreditNoteCommand(ledgerRepo, supplierRepo);
    const result = await command.execute({
      supplierId: id,
      companyId,
      amountPiasters: data.amountPiasters,
      referenceNumber: data.referenceNumber,
      reason: data.reason,
    });

    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
