import { NextRequest } from 'next/server';
import { ForbiddenError } from './errors';
import { getAuthContext } from './auth';

/**
 * The four accounting codes, as the tenant catalogue declares them.
 *
 * Reading the books is one thing; posting a voucher is another; reversing one that
 * has already moved money is a third; changing the chart is a fourth. A cashier
 * may take a receipt at the counter, and only the owner or the accountant reverses
 * a payment that has left the drawer.
 */
export type AccountingPermission =
  | 'accounting.view'
  | 'accounting.voucher.post'
  | 'accounting.voucher.reverse'
  | 'accounting.chart.manage';

export async function assertAccountingPermission(
  request: NextRequest,
  requiredPermission: AccountingPermission,
): Promise<void> {
  // The caller's codes come from the verified tenant token and nowhere else.
  const ctx = getAuthContext(request);
  const permissions = new Set<string>(ctx.branchRoles ?? []);

  if (permissions.has(requiredPermission) || permissions.has('*')) return;

  throw new ForbiddenError(requiredPermission);
}

export function getAccountingActorId(request: NextRequest): string {
  try {
    const ctx = getAuthContext(request);
    if (ctx.userId) return ctx.userId;
  } catch {
    // ignore — no auth context available
  }
  return 'system';
}
