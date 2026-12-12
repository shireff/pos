import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../../lib/auth';
import {
  assertAccountingPermission,
  getAccountingActorId,
} from '../../../../../../lib/accounting-permissions';
import { getAccountingDeps } from '../../../../../../lib/accounting-deps';
import { handleAccountingError } from '../../accounting-http';
import { ValidationError } from '../../../../../../lib/errors';
import { VoucherBodySchema } from '../../accounting.schemas';

/** سند صرف: money out, posted and numbered in one step. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.voucher.post');
    const parsed = VoucherBodySchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const actorId = getAccountingActorId(request);
    const result = await getAccountingDeps().paymentVoucher.execute({
      companyId: getCompanyId(request),
      branchId: parsed.data.branchId,
      amountPiasters: parsed.data.amountPiasters,
      occurredAt: parsed.data.occurredAt,
      partyName: parsed.data.partyName,
      description: parsed.data.description,
      cashAccountId: parsed.data.cashAccountId ?? null,
      contraAccountId: parsed.data.contraAccountId ?? null,
      expenseCategoryId: parsed.data.expenseCategoryId ?? null,
      purpose: parsed.data.purpose ?? null,
      createdByUserId: actorId,
      approvedByUserId: parsed.data.approvedByUserId ?? actorId,
    });
    return NextResponse.json(
      {
        success: true,
        data: {
          voucher: result.voucher.toProps(),
          entry: result.entry.toProps(),
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return handleAccountingError(error, request);
  }
}
