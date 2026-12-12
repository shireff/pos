import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../../../lib/auth';
import {
  assertAccountingPermission,
  getAccountingActorId,
} from '../../../../../../../lib/accounting-permissions';
import { getAccountingDeps } from '../../../../../../../lib/accounting-deps';
import { handleAccountingError } from '../../../accounting-http';
import { ValidationError } from '../../../../../../../lib/errors';
import { ReverseVoucherSchema } from '../../../accounting.schemas';

/**
 * Reverses a posted voucher with a contra voucher.
 *
 * The original is never edited: the contra carries its own series number and names
 * the voucher it undoes, and the reason is required because it is the only record
 * of why money moved twice.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.voucher.reverse');
    const { id } = await params;
    const parsed = ReverseVoucherSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const result = await getAccountingDeps().reverseVoucher.execute({
      companyId: getCompanyId(request),
      voucherId: id,
      reason: parsed.data.reason,
      reversedByUserId: getAccountingActorId(request),
    });
    return NextResponse.json({
      success: true,
      data: {
        original: result.original.toProps(),
        contra: result.contra.toProps(),
        entry: result.entry.toProps(),
      },
    });
  } catch (error) {
    return handleAccountingError(error, request);
  }
}
