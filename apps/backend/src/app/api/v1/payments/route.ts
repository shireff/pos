import { NextRequest, NextResponse } from 'next/server';
import {
  ProcessPaymentCommand,
  GetPaymentMethodsQuery,
} from '@packages/application-sales';
import {
  assertSalesPermission,
  assertTenderPermissions,
  getCompanyId,
} from '../../../../lib/sales-permissions';
import { handleApiError, ValidationError } from '../../../../lib/errors';
import { getSalesRepos } from '../sales/sales.deps';
import { ProcessPaymentSchema } from './payments.schemas';

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'payments.tender.record');

    const body: unknown = await request.json();
    const parsed = ProcessPaymentSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }
    const data = parsed.data;

    // The same per-tender check the sale route makes: taking a payment is the
    // act, and which tender it is decides whether this person may take it.
    await assertTenderPermissions(
      request,
      data.tenders.map((tender) => tender.tenderType),
    );

    const companyId = getCompanyId(request);
    const repos = getSalesRepos();

    const command = new ProcessPaymentCommand(
      repos.paymentTransactionRepo,
      repos.paymentMethodRepo,
    );
    const result = await command.execute({
      companyId,
      orderId: data.orderId,
      tenders: data.tenders,
    });

    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    // Listing the tenders the shop accepts is part of taking money, not part of
    // configuring a provider. It used to require payments.provider.configure, so
    // a cashier could not see how the shop takes payment in order to take one.
    await assertSalesPermission(request, 'sales.view');
    const companyId = getCompanyId(request);

    const repos = getSalesRepos();
    const query = new GetPaymentMethodsQuery(repos.paymentMethodRepo);
    const methods = await query.execute({ companyId });

    return NextResponse.json({ success: true, data: methods });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
