import { NextRequest, NextResponse } from 'next/server';
import { CustomerStatementPeriodService } from '@packages/domain-crm';
import {
  MongoCreditLedgerEntryRepository,
  MongoCustomerRepository,
} from '@packages/infrastructure-mongodb';
import { getCompanyId } from '../../../../../../lib/auth';
import { assertCustomersPermission } from '../../../../../../lib/customers-permissions';
import { handleApiError, NotFoundError, ValidationError } from '../../../../../../lib/errors';

/**
 * GET /api/v1/customers/[id]/statement?from=&to= — the page a wholesaler hands
 * to a customer who is disputing their balance.
 *
 * It opens with what was owed before the period and closes at the number the
 * ledger holds, line by line, so the customer can add it up themselves. The
 * labels come back in Arabic first and English second, because the statement is
 * printed on the shop's own paper and the shop writes in Arabic.
 */
const LABELS = {
  title: { ar: 'كشف حساب عميل', en: 'Customer statement of account' },
  opening: { ar: 'الرصيد الافتتاحي', en: 'Opening balance' },
  date: { ar: 'التاريخ', en: 'Date' },
  document: { ar: 'المستند', en: 'Document' },
  dueDate: { ar: 'تاريخ الاستحقاق', en: 'Due date' },
  debit: { ar: 'مدين', en: 'Charged' },
  credit: { ar: 'دائن', en: 'Paid' },
  balance: { ar: 'الرصيد', en: 'Balance' },
  charged: { ar: 'إجمالي المدين', en: 'Total charged' },
  paid: { ar: 'إجمالي المدفوع', en: 'Total paid' },
  closing: { ar: 'الرصيد الختامي', en: 'Closing balance' },
  terms: { ar: 'مدة السداد (يوم)', en: 'Credit terms (days)' },
  limit: { ar: 'حد الائتمان', en: 'Credit limit' },
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCustomersPermission(request, 'customers.view');

    const { id } = await params;
    const companyId = getCompanyId(request);
    const url = new URL(request.url);
    const to = url.searchParams.get('to') ?? new Date().toISOString();
    const from =
      url.searchParams.get('from') ??
      new Date(Date.parse(to) - 30 * 24 * 60 * 60 * 1000).toISOString();

    if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
      throw new ValidationError('The statement needs a from and a to date it can read');
    }
    if (Date.parse(from) > Date.parse(to)) {
      throw new ValidationError('The statement cannot start after it ends');
    }

    const customers = new MongoCustomerRepository();
    const customer = await customers.findById(id, companyId);
    if (!customer) throw new NotFoundError('Customer', id);

    const entries = await new MongoCreditLedgerEntryRepository().findByCustomer(id, companyId, 10000, 0);
    const period = CustomerStatementPeriodService.build({ entries, from, to });

    return NextResponse.json({
      success: true,
      data: {
        customer: {
          id: customer.id,
          name: customer.name,
          phone: customer.phone,
          taxIdentity: customer.taxIdentity,
          creditLimitPiasters: customer.creditLimitPiasters,
          creditTermsDays: customer.creditTermsDays,
        },
        period,
        labels: LABELS,
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
