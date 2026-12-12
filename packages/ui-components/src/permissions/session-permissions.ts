import { useCallback, useEffect, useState } from 'react';
import { client } from '../platform/api-client';
import { ApiEndpoints } from '../platform/endpoints';
import { useSharedSelector } from '../store/hooks';

/**
 * What the signed-in person may do, as every screen needs it.
 *
 * The server already refuses an action the token does not carry; this exists so
 * a screen does not offer an action that will be refused. The two have to agree,
 * so both read the same codes: the API enforces them from the verified token,
 * and this reads the same list from `/api/auth/me`.
 *
 * Everything here fails closed. Until the list has actually arrived the screen
 * knows nothing about the person, and "knows nothing" must render as "no
 * permission", never as "all permissions": a register that shows every button
 * while it waits is a register that shows a cashier the refund button.
 *
 * The list belongs to one session, not to the app run. It is cached against the
 * person it was read for, so a cashier who signs out and an owner who signs in on
 * the same till cannot inherit the cashier's list: a cache entry for another
 * session is never read, and a read that arrives late is never applied.
 */
export type PermissionStatus = 'loading' | 'ready' | 'failed';

export interface SessionPermissions {
  readonly status: PermissionStatus;
  readonly codes: readonly string[];
  /** True only when the list has arrived and contains the code. */
  readonly can: (code: string) => boolean;
}

/**
 * The decision itself, kept as a pure function so it can be tested without a
 * React tree and without a network call.
 *
 * The wildcard is honoured because the server honours it: rbac.ts hands an Owner
 * the single code `*`, and every API guard treats it as "any code". If this read
 * the list literally, an Owner would open the register and find no buttons at
 * all, which is the same divergence in the other direction.
 */
export function canWithCodes(
  status: PermissionStatus,
  codes: readonly string[],
  code: string,
): boolean {
  if (status !== 'ready') return false;
  return codes.includes('*') || codes.includes(code);
}

/**
 * Every code that opens some part of the reports screen.
 *
 * The report routes are guarded per report (`reports.view.sales` for the daily
 * figures, `reports.view.financial` for profit and loss), so "may see reports" is
 * not one code. Both shells ask this one question in the same way, which is what
 * stops a till offering a screen the desktop refuses, or the reverse.
 */
export const REPORT_CODES = [
  'reports.view',
  'reports.view.sales',
  'reports.view.financial',
  'reports.view.inventory',
  'reports.view.employees',
  'reports.view.customers',
  'reports.view.purchasing',
  'reports.all_branches',
  'reports.branch_comparison.view',
] as const;

/** True when the person may open any report at all. */
export function canOpenReports(permissions: SessionPermissions): boolean {
  if (permissions.status !== 'ready') return false;
  return REPORT_CODES.some((code) => permissions.can(code));
}

/**
 * Which session a permission list belongs to.
 *
 * A token is what makes a session; the person is what the list is about. Signing
 * out ends the identity, and signing in as somebody else starts a different one,
 * so nothing cached for the first person can be read for the second.
 */
export function sessionIdentity(
  token: string | null | undefined,
  userId: string | null | undefined,
): string | null {
  if (typeof token !== 'string' || token.trim().length === 0) return null;
  const id = typeof userId === 'string' ? userId.trim() : '';
  return id.length > 0 ? `user:${id}` : `token:${token.trim()}`;
}

interface LoadedPermissions {
  readonly identity: string;
  readonly status: PermissionStatus;
  readonly codes: readonly string[];
}

let cached: LoadedPermissions | null = null;
let inFlight: { identity: string; promise: Promise<LoadedPermissions> } | null = null;

/** Forgets the cached list. A sign-out, and tests, call it. */
export function resetSessionPermissions(): void {
  cached = null;
  inFlight = null;
}

async function fetchPermissions(identity: string): Promise<LoadedPermissions> {
  try {
    const response = await client.get(ApiEndpoints.AuthMe);
    const codes = response.data?.data?.branchRoles;
    if (!Array.isArray(codes)) {
      // A body without the list is not a person with every permission.
      return { identity, status: 'failed', codes: [] };
    }
    return {
      identity,
      status: 'ready',
      codes: codes.filter((code): code is string => typeof code === 'string'),
    };
  } catch {
    return { identity, status: 'failed', codes: [] };
  }
}

/**
 * Reads the list for one session, sharing an in-flight read between screens so a
 * till with four panels does not send four requests.
 *
 * Exported so the rule that matters can be tested without a React tree: an answer
 * is only ever cached under the session it was read for.
 */
export function readSessionPermissions(identity: string): Promise<LoadedPermissions> {
  if (cached && cached.identity === identity) return Promise.resolve(cached);
  if (inFlight && inFlight.identity === identity) return inFlight.promise;

  const promise = fetchPermissions(identity).then((entry) => {
    if (inFlight?.identity === identity) inFlight = null;
    cached = entry;
    return entry;
  });
  inFlight = { identity, promise };
  return promise;
}

/**
 * The permission list for the current session.
 *
 * One read is shared by every screen that asks, and a failure is not retried in a
 * loop: the screen keeps rendering without the gated actions until the session
 * changes. A session change is a different identity, which is a different read.
 */
export function useSessionPermissions(): SessionPermissions {
  const token = useSharedSelector((state) => state.auth?.token ?? null);
  const userId = useSharedSelector((state) => state.auth?.user?.id ?? null);
  const identity = sessionIdentity(token, userId);

  const [entry, setEntry] = useState<LoadedPermissions | null>(() =>
    identity && cached && cached.identity === identity ? cached : null,
  );

  useEffect(() => {
    if (!identity) {
      // Nobody is signed in, so there is no list to keep.
      resetSessionPermissions();
      setEntry(null);
      return;
    }

    const known = cached && cached.identity === identity ? cached : null;
    if (known) {
      setEntry(known);
      return;
    }

    let mounted = true;
    setEntry(null);
    void readSessionPermissions(identity).then((read) => {
      // A read that lands after the session changed is not this session's answer.
      if (mounted && read.identity === identity) setEntry(read);
    });
    return () => {
      mounted = false;
    };
  }, [identity]);

  const effective = entry && entry.identity === identity ? entry : null;
  const status: PermissionStatus = effective?.status ?? 'loading';
  const codes: readonly string[] = effective?.codes ?? [];

  const can = useCallback((code: string) => canWithCodes(status, codes, code), [status, codes]);

  return { status, codes, can };
}

/**
 * The code that opens each printed document.
 *
 * One map, because the act and its code have to agree: the server refuses a print
 * whose token lacks the code, and a screen that offered the button anyway would
 * be offering an action that cannot complete. A print action with no code, or a
 * code with no action, is the same defect seen from two sides.
 */
export const PRINT_CODES = {
  receipt: 'printing.receipt.print',
  invoice: 'printing.invoice.print',
  /** A second copy of an already-issued tax invoice: its own authority. */
  reprint: 'printing.invoice.reprint',
  quotation: 'printing.quotation.issue',
  return: 'printing.return.print',
  report: 'printing.report.print',
} as const;

export type PrintedDocument = keyof typeof PRINT_CODES;

/**
 * Whether this session may print this kind of document.
 *
 * Two conditions, in the order the rule says: the shop has printing (the
 * platform's grant and the owner's switch, resolved into `printingEnabled`), then
 * the person's role holds the code. `undefined` means the profile does not say —
 * a local row written before the gate existed — and the role decides on its own,
 * because a till that loses the network must still print the receipt it printed
 * yesterday. An explicit `false` refuses.
 *
 * Fails closed while the permission list is loading, and inside `can` too, so a
 * caller that passes its own permissions object cannot open the register early.
 */
export function canPrint(
  permissions: Pick<SessionPermissions, 'status' | 'can'>,
  document: PrintedDocument,
  printingEnabled?: boolean,
): boolean {
  if (printingEnabled === false) return false;
  if (permissions.status !== 'ready') return false;
  return permissions.can(PRINT_CODES[document]);
}
