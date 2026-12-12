import { NextRequest, NextResponse } from 'next/server';
import { CreateQuoteCommand, ListQuotesQuery } from '@packages/application-sales';
import { MongoQuoteNumberAllocator, MongoQuoteRepository } from '@packages/infrastructure-mongodb';
import { assertSalesPermission, getActorId, getCompanyId } from '../../../../lib/sales-permissions';
import { handleApiError, ValidationError } from '../../../../lib/errors';
import { CreateQuoteSchema } from './quotes.schemas';
import { serializeQuote } from './serialize';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.view');
    const companyId = getCompanyId(request);
    const url = new URL(request.url);
    const quotes = await new ListQuotesQuery(new MongoQuoteRepository()).execute({
      companyId,
      branchId: url.searchParams.get('branchId') ?? undefined,
    });
    return NextResponse.json({ success: true, data: quotes.map(serializeQuote) });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');
    const body: unknown = await request.json();
    const parsed = CreateQuoteSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((e) => e.message).join('; '));
    }
    const data = parsed.data;
    const companyId = getCompanyId(request);

    const command = new CreateQuoteCommand(new MongoQuoteRepository(), new MongoQuoteNumberAllocator());
    const quote = await command.execute({
      companyId,
      branchId: data.branchId,
      createdByUserId: getActorId(request),
      customerId: data.customerId ?? null,
      customerName: data.customerName ?? null,
      validUntil: data.validUntil,
      notes: data.notes ?? null,
      lines: data.lines,
    });

    return NextResponse.json({ success: true, data: serializeQuote(quote) }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
