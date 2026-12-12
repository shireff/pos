import { NextRequest, NextResponse } from 'next/server';
import {
  ShiftNotRecordedError,
  ShiftResolutionError,
  ShiftResolver,
  ShiftSummaryReport,
  parseShiftRef,
  shiftViewScope,
} from '@packages/application-reports';
import { getAuthContext } from '../../../../../lib/auth';
import { DomainError, handleApiError, ValidationError } from '../../../../../lib/errors';
import { assertAnyReportsPermission } from '../../../../../lib/reports-permissions';
import { getReportsRepos } from '../reports.deps';
import { getAccountingDeps } from '../../../../../lib/accounting-deps';

/**
 * GET /v1/reports/shift-summary?ref=current|3|<shiftSessionId>&branchId=&date=
 *
 * One shift's takings and its drawer reconciliation, in the same figures the
 * daily sales report shows for the same orders. `ref` is what the caller means:
 * `current` (the default) is their open shift, a number is that shift of the
 * branch's day, anything else is a shift session id.
 *
 * Who may see which shift is decided once, by `shiftViewScope`: a caller holding
 * only the shift reconciliation permission resolves their own shifts, and asking
 * for another cashier's shift reads as "no such shift" rather than confirming it
 * exists (Permission_Matrix.md §5, Reports.md §4).
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAnyReportsPermission(request, [
      'sales.shift.reconciliation.view',
      'reports.view.sales',
    ]);

    const ctx = getAuthContext(request);
    const url = new URL(request.url);
    const ref = parseShiftRef(url.searchParams.get('ref') ?? url.searchParams.get('shift'));
    const branchId = url.searchParams.get('branchId');
    const date = url.searchParams.get('date') ?? undefined;

    const repos = getReportsRepos();
    const resolver = new ShiftResolver(repos.shiftRepo);
    const resolved = await resolver.resolve(
      {
        companyId: ctx.companyId,
        branchId,
        cashierId: ctx.userId,
        scope: shiftViewScope(ctx.branchRoles ?? []),
        date,
      },
      ref,
    );

    const report = new ShiftSummaryReport(repos.shiftSummaryRepo);
    const result = await report.execute({
      companyId: ctx.companyId,
      branchId: resolved.branchId,
      shiftSessionId: resolved.id,
      cashierId: resolved.cashierId,
      shiftNumber: resolved.shiftNumber,
    });

    // The drawer's figures come from the ledger, once, and are shown inside the
    // shift summary rather than computed a second time beside it: float, cash
    // sales, receipt vouchers, payment vouchers and refunds, then the expected
    // cash the cashier counts against. A shop with no chart yet gets null and the
    // reason, not a silently empty drawer.
    let cashPosition: unknown = null;
    let cashPositionNote: string | null = null;
    try {
      const session = await repos.shiftRepo.findById(ctx.companyId, resolved.id);
      if (session) {
        cashPosition = await getAccountingDeps().shiftCash.execute({
          companyId: ctx.companyId,
          branchId: resolved.branchId,
          from: session.openedAt,
          to: session.closedAt ?? new Date().toISOString(),
          openingFloatPiasters: session.openingCashPiasters,
        });
      } else {
        cashPositionNote = 'shift session not found, so the ledger figures cannot be placed in time';
      }
    } catch (error) {
      cashPositionNote = error instanceof Error ? error.message : 'the books could not be read';
    }

    return NextResponse.json({
      success: true,
      data: { ...result, cashPosition, cashPositionNote },
    });
  } catch (error) {
    return handleApiError(toApiError(error), request);
  }
}

/** Turns the reports layer's own failures into the API's error envelope. */
function toApiError(error: unknown): unknown {
  if (error instanceof ShiftResolutionError) {
    return error.code === 'SHIFT_INVALID_REF'
      ? new ValidationError(error.message)
      : new DomainError('NOT_FOUND', error.message, 404);
  }
  if (error instanceof ShiftNotRecordedError) {
    return new DomainError('NOT_FOUND', error.message, 404);
  }
  return error;
}
