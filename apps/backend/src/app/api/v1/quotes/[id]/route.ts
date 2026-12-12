import { NextRequest, NextResponse } from 'next/server';
import { GetQuoteQuery } from '@packages/application-sales';
import { MongoQuoteRepository } from '@packages/infrastructure-mongodb';
import { assertSalesPermission, getCompanyId } from '../../../../../lib/sales-permissions';
import { handleApiError, NotFoundError } from '../../../../../lib/errors';
import { serializeQuote } from '../serialize';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    await assertSalesPermission(request, 'sales.view');
    const quote = await new GetQuoteQuery(new MongoQuoteRepository()).execute({
      companyId: getCompanyId(request),
      quoteId: id,
    });
    if (!quote) throw new NotFoundError('Quote', id);
    return NextResponse.json({ success: true, data: serializeQuote(quote) });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
