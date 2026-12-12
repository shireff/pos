import { NextRequest, NextResponse } from 'next/server';
import { CloseShiftCommand } from '@packages/application-sales';
import { assertSalesPermission, getActorId, getCompanyId } from '../../../../../../lib/sales-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { getSalesRepos } from '../../../sales/sales.deps';
import { CloseShiftSchema } from '../../../sales/sales.schemas';
import { serializeShift } from '../../../sales/serialize';
import { getAccountingDeps } from '../../../../../../lib/accounting-deps';
import { postShiftClosed } from '../../../../../../lib/shift-accounting';

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.shift.open_close');

    const body: unknown = await request.json();
    const parsed = CloseShiftSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }
    const data = parsed.data;

    const companyId = getCompanyId(request);
    const cashierId = getActorId(request);
    const { shiftRepo } = getSalesRepos();

    // The branch comes from the session being closed, never from a literal: a shop
    // with a second branch would otherwise close this drawer against the wrong one.
    const open = await shiftRepo.findById(data.shiftSessionId);
    if (!open) throw new ValidationError('No such shift session');
    if (open.companyId !== companyId) throw new ValidationError('No such shift session');

    // What the drawer should hold, read before the close itself posts, or the
    // transfer would count as a movement of the shift it is closing.
    const closedAt = new Date().toISOString();
    let expectedPiasters: number | null = null;
    try {
      const position = await getAccountingDeps().shiftCash.execute({
        companyId,
        branchId: open.branchId,
        from: open.openedAt,
        to: closedAt,
        openingFloatPiasters: open.openingCashPiasters,
      });
      expectedPiasters = position.expectedPiasters;
    } catch {
      // No chart yet: the closure still has to happen, and it says the expected
      // figure is unknown rather than inventing one.
      expectedPiasters = null;
    }

    const command = new CloseShiftCommand(shiftRepo);
    const session = await command.execute({
      companyId,
      branchId: open.branchId,
      cashierId,
      shiftSessionId: data.shiftSessionId,
      closingCashPiasters: data.closingCashPiasters,
    });

    const counted = session.closingCashPiasters ?? data.closingCashPiasters;
    const differencePiasters = expectedPiasters === null ? null : counted - expectedPiasters;
    const accounting =
      expectedPiasters === null
        ? { posted: false, entryNumber: null, problem: 'expected_cash_unknown' }
        : await postShiftClosed({
            companyId,
            branchId: session.branchId,
            shiftId: session.id,
            countedPiasters: counted,
            expectedPiasters,
            closedAt: session.closedAt ?? closedAt,
            cashierId,
          });

    return NextResponse.json({
      success: true,
      data: {
        ...serializeShift(session),
        // The closure says what the drawer should have held and what it came to,
        // so a difference is a number on the document and not a surprise later.
        expectedCashPiasters: expectedPiasters,
        differencePiasters,
        accounting,
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
