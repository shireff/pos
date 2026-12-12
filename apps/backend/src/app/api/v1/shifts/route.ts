import { NextRequest, NextResponse } from 'next/server';
import { OpenShiftCommand } from '@packages/application-sales';
import { assertSalesPermission, getActorId, getCompanyId } from '../../../../lib/sales-permissions';
import { handleApiError, ValidationError } from '../../../../lib/errors';
import { getSalesRepos } from '../sales/sales.deps';
import { OpenShiftSchema } from '../sales/sales.schemas';
import { serializeShift } from '../sales/serialize';
import { postShiftOpened } from '../../../../lib/shift-accounting';

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.shift.open_close');

    const body: unknown = await request.json();
    const parsed = OpenShiftSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }
    const data = parsed.data;

    const companyId = getCompanyId(request);
    const cashierId = data.cashierId ?? getActorId(request);
    const { shiftRepo } = getSalesRepos();

    const command = new OpenShiftCommand(shiftRepo);
    const session = await command.execute({
      companyId,
      branchId: data.branchId,
      cashierId,
      openingCashPiasters: data.openingCashPiasters,
    });

    // The float moved out of the safe into this branch's drawer: the books say so
    // too, or the owner's cash never left the safe on paper.
    const accounting = await postShiftOpened({
      companyId,
      branchId: session.branchId,
      shiftId: session.id,
      amountPiasters: session.openingCashPiasters,
      openedAt: session.openedAt,
      cashierId,
    });

    return NextResponse.json(
      { success: true, data: { ...serializeShift(session), accounting } },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
