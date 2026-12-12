import { Quote, type QuoteProps } from '@packages/domain-sales';
import type { QuoteNumberPort, QuoteRepository } from '@packages/application-sales';
import { getMongoDb } from '../src/mongo-connection';

/**
 * Quotes, kept apart from orders on purpose: a quote is not a sale and must
 * never appear in a takings report or an invoice series.
 */
export class MongoQuoteRepository implements QuoteRepository {
  async findById(id: string, companyId: string): Promise<Quote | null> {
    const db = await getMongoDb();
    const doc = await db.collection<any>('quotes').findOne({ _id: id, company_id: companyId });
    return doc ? MongoQuoteRepository.reconstitute(doc) : null;
  }

  async findByCompany(companyId: string, branchId?: string): Promise<Quote[]> {
    const db = await getMongoDb();
    const query: Record<string, unknown> = { company_id: companyId };
    if (branchId) query.branch_id = branchId;
    const docs = await db.collection<any>('quotes').find(query).sort({ created_at: -1 }).toArray();
    return docs.map((d) => MongoQuoteRepository.reconstitute(d));
  }

  async save(quote: Quote): Promise<void> {
    const db = await getMongoDb();
    const now = new Date();
    await db.collection<any>('quotes').updateOne(
      { _id: quote.id },
      {
        $set: {
          company_id: quote.companyId,
          branch_id: quote.branchId,
          quote_number: quote.quoteNumber,
          customer_id: quote.customerId,
          customer_name: quote.customerName,
          created_by_user_id: quote.createdByUserId,
          status: quote.status,
          valid_until: new Date(quote.validUntil),
          lines: quote.lines,
          subtotal_piasters: quote.subtotalPiasters,
          discount_total_piasters: quote.discountTotalPiasters,
          total_piasters: quote.totalPiasters,
          converted_order_id: quote.convertedOrderId,
          notes: quote.notes,
          updated_at: now,
        },
        $setOnInsert: { created_at: new Date(quote.createdAt) },
      },
      { upsert: true },
    );
  }

  private static reconstitute(doc: any): Quote {
    const props: QuoteProps = {
      id: doc._id,
      companyId: doc.company_id,
      branchId: doc.branch_id,
      quoteNumber: doc.quote_number,
      customerId: doc.customer_id ?? null,
      customerName: doc.customer_name ?? null,
      createdByUserId: doc.created_by_user_id,
      status: doc.status,
      validUntil: new Date(doc.valid_until).toISOString(),
      lines: (doc.lines ?? []).map((l: any) => ({
        id: l.id,
        quoteId: doc._id,
        productVariantId: l.productVariantId,
        productId: l.productId,
        description: l.description,
        quantity: l.quantity,
        unitPricePiasters: l.unitPricePiasters,
        discountAmountPiasters: l.discountAmountPiasters,
      })),
      subtotalPiasters: doc.subtotal_piasters,
      discountTotalPiasters: doc.discount_total_piasters,
      totalPiasters: doc.total_piasters,
      convertedOrderId: doc.converted_order_id ?? null,
      notes: doc.notes ?? null,
      createdAt: new Date(doc.created_at).toISOString(),
      updatedAt: new Date(doc.updated_at).toISOString(),
    };
    return Quote.reconstitute(props);
  }
}

/**
 * The quote number series.
 *
 * `Q-YYYYMMDD-####` per company, allocated atomically with $inc on a counter
 * document, so two tills issuing quotes at the same moment never take the same
 * number. It is a separate counter from anything an invoice uses.
 */
export class MongoQuoteNumberAllocator implements QuoteNumberPort {
  async next(input: { companyId: string; branchId: string; at: Date }): Promise<string> {
    const db = await getMongoDb();
    const day = input.at.toISOString().slice(0, 10).replace(/-/g, '');
    const key = `${input.companyId}:quote:${day}`;
    const result = await db
      .collection<any>('counters')
      .findOneAndUpdate(
        { _id: key },
        { $inc: { seq: 1 }, $setOnInsert: { company_id: input.companyId, created_at: new Date() } },
        { upsert: true, returnDocument: 'after' },
      );
    const seq = (result.value?.seq ?? result.seq ?? 1) as number;
    return `Q-${day}-${String(seq).padStart(4, '0')}`;
  }
}
