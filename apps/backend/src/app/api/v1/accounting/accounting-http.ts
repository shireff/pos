import { NextRequest, NextResponse } from 'next/server';
import { AccountingError } from '@packages/domain-accounting';
import { handleApiError } from '../../../../lib/errors';

/**
 * A refusal from the books, answered as a refusal rather than a crash.
 *
 * An AccountingError carries a stable code and the numbers behind it, so the
 * screen can say which rule stopped the posting. It is a 422: the request was
 * understood and refused on purpose.
 */
export function handleAccountingError(error: unknown, request: NextRequest): NextResponse {
  if (error instanceof AccountingError) {
    const requestId = request.headers.get('x-request-id') ?? crypto.randomUUID();
    return NextResponse.json(
      {
        success: false,
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
          requestId,
        },
      },
      { status: 422, headers: { 'X-Request-Id': requestId } },
    );
  }
  return handleApiError(error, request);
}

/** The period a report covers, defaulting to the current month. */
export function readPeriod(url: URL): { from: string; to: string } {
  const now = new Date();
  const firstOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return {
    from: url.searchParams.get('from') ?? firstOfMonth.toISOString(),
    to: url.searchParams.get('to') ?? new Date().toISOString(),
  };
}
