import { NextRequest, NextResponse } from 'next/server';
import {
  CustomerAgeingReport,
  type AgeingCustomerDirectory,
  type AgeingEntrySource,
  type ReceivableBalanceSource,
} from '@packages/application-reports';
import {
  MongoAccountRepository,
  MongoCreditLedgerEntryRepository,
  MongoCustomerRepository,
  MongoJournalEntryRepository,
} from '@packages/infrastructure-mongodb';
import { assertReportsPermission, getCompanyId } from '../../../../../lib/reports-permissions';
import { handleApiError } from '../../../../../lib/errors';

/**
 * GET /api/v1/reports/customer-ageing — who owes the shop, how much, how late.
 *
 * The receivable side is read from the books, not assumed: the account is found
 * by its code in the shop's own chart, and the balance is the fold of the posted
 * lines up to `asOf`. The report then states the difference against the customer
 * balances, so a charge that never reached the ledger is a visible number rather
 * than a discrepancy the owner finds a month later.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertReportsPermission(request, 'reports.view.sales');

    const url = new URL(request.url);
    const companyId = getCompanyId(request);
    const asOf = url.searchParams.get('asOf') ?? new Date().toISOString();

    const entryRepo = new MongoCreditLedgerEntryRepository();
    const customerRepo = new MongoCustomerRepository();
    const accountRepo = new MongoAccountRepository();
    const journalRepo = new MongoJournalEntryRepository();

    const entries: AgeingEntrySource = {
      findForCompany: async (id) => entryRepo.findForCompany(id),
    };
    const customers: AgeingCustomerDirectory = {
      findForCompany: async (id, ids) => {
        const all = await customerRepo.findByCompany(id);
        return all
          .filter((c) => ids.includes(c.id))
          .map((c) => ({
            customerId: c.id,
            name: c.name,
            creditLimitPiasters: c.creditLimitPiasters,
            creditTermsDays: c.creditTermsDays,
          }));
      },
    };
    const receivable: ReceivableBalanceSource = {
      receivableBalancePiasters: async (id, at) => {
        const account = await accountRepo.findByCode(id, '112');
        if (!account) return 0;
        const journal = await journalRepo.findUpTo(id, at);
        let balance = 0;
        for (const entry of journal) {
          for (const line of entry.lines) {
            if (line.accountId === account.id) balance += line.signedPiasters;
          }
        }
        return balance;
      },
    };

    const report = new CustomerAgeingReport(entries, customers, receivable);
    const result = await report.execute({ companyId, asOf });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
