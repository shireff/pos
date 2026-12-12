import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../../lib/auth';
import { assertAccountingPermission } from '../../../../../../lib/accounting-permissions';
import { getAccountingDeps } from '../../../../../../lib/accounting-deps';
import { handleAccountingError, readPeriod } from '../../accounting-http';
import { ValidationError } from '../../../../../../lib/errors';

/**
 * What the drawer should hold at the end of a shift.
 *
 * Opening float plus cash sales plus receipt vouchers, less payment vouchers and
 * refunds, with the voucher totals as their own lines so the cashier reconciles
 * against a figure they recognise rather than a difference they have to explain.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.view');
    const url = new URL(request.url);
    const period = readPeriod(url);
    const branchId = url.searchParams.get('branchId');
    if (!branchId) throw new ValidationError('branchId is required: a drawer belongs to a branch.');
    const openingFloatPiasters = Number(url.searchParams.get('openingFloatPiasters') ?? '0');
    if (!Number.isInteger(openingFloatPiasters) || openingFloatPiasters < 0) {
      throw new ValidationError('openingFloatPiasters must be a whole number of piasters.');
    }
    const position = await getAccountingDeps().shiftCash.execute({
      companyId: getCompanyId(request),
      branchId,
      from: period.from,
      to: period.to,
      openingFloatPiasters,
    });
    return NextResponse.json({ success: true, data: position });
  } catch (error) {
    return handleAccountingError(error, request);
  }
}
