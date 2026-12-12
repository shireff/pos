import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../../../lib/auth';
import { handleApiError } from '../../../../../../../lib/errors';
import { getEInvoicingDeps } from '../../../../../../../lib/e-invoicing-deps';
import { toApiError } from '../../../../../../../lib/e-invoicing-http';

/** Submits one invoice now, whatever its backoff says. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    // The company id comes from the token, so one tenant cannot submit another's.
    getCompanyId(request);
    const state = await getEInvoicingDeps().submitInvoice.execute({ invoiceId: (await context.params).id });
    return NextResponse.json({ success: true, data: { state } });
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}
