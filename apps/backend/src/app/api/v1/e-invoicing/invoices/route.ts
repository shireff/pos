import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../lib/auth';
import { handleApiError } from '../../../../../lib/errors';
import { getEInvoicingDeps } from '../../../../../lib/e-invoicing-deps';
import { toApiError } from '../../../../../lib/e-invoicing-http';

/**
 * Every invoice and where it stands (docs/Zatca.md §6).
 *
 * Open to every user of the tenant, because a cashier is who notices an invoice
 * stuck in `queued` or refused as `rejected`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const params = new URL(request.url).searchParams;
    const invoices = await getEInvoicingDeps().listInvoices.execute({
      companyId,
      branchId: params.get('branchId') ?? undefined,
      state: (params.get('state') as never) ?? undefined,
    });
    return NextResponse.json({
      success: true,
      data: {
        invoices: invoices.map((invoice) => ({
          id: invoice.id,
          branchId: invoice.branchId,
          orderId: invoice.orderId,
          invoiceNumber: invoice.invoiceNumber,
          uuid: invoice.uuid,
          kind: invoice.kind,
          invoiceCounterValue: invoice.invoiceCounterValue,
          issuedAt: invoice.issuedAt,
          state: invoice.state,
          attempts: invoice.attempts,
          nextAttemptAt: invoice.nextAttemptAt ?? null,
          lastError: invoice.lastError ?? null,
          rejection: invoice.rejection ?? null,
          qr: invoice.qr,
        })),
      },
    });
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}
