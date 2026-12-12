import { useCallback, useEffect, useState } from 'react';
import { client } from '../platform/api-client';
import { ApiEndpoints } from '../platform/endpoints';

/**
 * What the signed-in person may do, as the register needs it.
 *
 * The server already refuses an action the token does not carry; this exists so
 * the screen does not offer an action that will be refused. The two have to
 * agree, so both read the same codes: the API enforces them from the verified
 * token, and this reads the same list from `/api/auth/me`.
 *
 * Everything here fails closed. Until the list has actually arrived the screen
 * knows nothing about the person, and "knows nothing" must render as "no
 * permission", never as "all permissions": a register that shows every button
 * while it waits is a register that shows a cashier the refund button.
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
 * The wildcard is honoured because the server honours it: rbac.ts hands an
 * Owner the single code `*`, and every API guard treats it as "any code". If
 * this read the list literally, an Owner would open the register and find no
 * buttons at all, which is the same divergence in the other direction.
 */
export function canWithCodes(
  status: PermissionStatus,
  codes: readonly string[],
  code: string,
): boolean {
  if (status !== 'ready') return false;
  return codes.includes('*') || codes.includes(code);
}

interface LoadedPermissions {
  readonly status: PermissionStatus;
  readonly codes: readonly string[];
}

let cached: LoadedPermissions | null = null;
let inFlight: Promise<LoadedPermissions> | null = null;

/** Forgets the cached list. Tests use it; a sign-out should call it too. */
export function resetSessionPermissions(): void {
  cached = null;
  inFlight = null;
}

async function fetchPermissions(): Promise<LoadedPermissions> {
  try {
    const response = await client.get(ApiEndpoints.AuthMe);
    const codes = response.data?.data?.branchRoles;
    if (!Array.isArray(codes)) {
      // A body without the list is not a person with every permission.
      return { status: 'failed', codes: [] };
    }
    return { status: 'ready', codes: codes.filter((code): code is string => typeof code === 'string') };
  } catch {
    return { status: 'failed', codes: [] };
  }
}

function load(): Promise<LoadedPermissions> {
  if (cached) return Promise.resolve(cached);
  if (!inFlight) {
    inFlight = fetchPermissions().then((result) => {
      cached = result;
      inFlight = null;
      return result;
    });
  }
  return inFlight;
}

/**
 * The permission list for the current session, fetched once per app run.
 *
 * One fetch is shared by every screen that asks, so a till with four panels
 * does not send four requests, and a failure is not retried in a loop: the
 * screen keeps rendering without the gated actions until the session changes.
 */
export function useSessionPermissions(): SessionPermissions {
  const [state, setState] = useState<LoadedPermissions>(
    cached ?? { status: 'loading', codes: [] },
  );

  useEffect(() => {
    let mounted = true;
    if (cached?.status === 'ready') {
      setState(cached);
      return () => {
        mounted = false;
      };
    }
    void load().then((result) => {
      if (mounted) setState(result);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const can = useCallback(
    (code: string) => canWithCodes(state.status, state.codes, code),
    [state.status, state.codes],
  );

  return { status: state.status, codes: state.codes, can };
}
