import { ChartOfAccounts } from '../aggregates/chart-of-accounts';
import { AccountingError } from '../errors';
import { assertPiasters } from '../guards';
import { JournalLine, type AccountRole, type SaleTenderType } from '../value-objects';

export interface SaleTenderInput {
  tenderType: SaleTenderType;
  /** What the customer handed over, before change. */
  amountPiasters: number;
}

export interface SalePostingInput {
  companyId: string;
  branchId: string;
  orderId: string;
  clientTxnId: string;
  invoiceNumber: string | null;
  occurredAt: string;
  subtotalPiasters: number;
  discountTotalPiasters: number;
  taxTotalPiasters: number;
  grandTotalPiasters: number;
  /** Everything handed over, change included. */
  tenderedPiasters: number;
  changePiasters: number;
  /** What the goods cost the shop, from the sale lines' cost snapshot. Zero when unknown. */
  costTotalPiasters: number;
  tenders: SaleTenderInput[];
  cashierId: string | null;
}

/**
 * Which account a tender lands in.
 *
 * Cash goes to the branch's own drawer. A card settles into the bank, a wallet
 * into the wallet account, a sale on account into receivables, and store credit
 * into the customer balances the shop owes. The mapping is a table so a new
 * tender type cannot silently post nowhere: an unknown one is refused.
 */
const TENDER_ACCOUNT: Record<SaleTenderType, AccountRole | 'cash'> = {
  cash: 'cash',
  card: 'bank',
  bank_transfer: 'bank',
  vodafone_cash: 'wallet',
  orange_cash: 'wallet',
  etisalat_cash: 'wallet',
  we_pay: 'wallet',
  instapay: 'wallet',
  customer_credit: 'receivable',
  store_credit: 'store_credit_liability',
};

/**
 * Turns a completed sale into journal lines.
 *
 * The rule the shop asked about, stated once: a 150 sale where the customer hands
 * over 200 puts 150 in the drawer. The 50 is change the cashier gives back, so it
 * never enters the books: there is no change account, no negative tender and no
 * line for it. The cash line carries what stayed in the drawer, and the receipt
 * prints the 200 and the 50 so the cashier's count agrees with the ledger.
 *
 * Cost of goods is posted with the sale when the lines carry a cost snapshot, so
 * the profit in the reports is gross profit and not just revenue.
 */
export class SalePosting {
  /** What the drawer keeps out of the cash handed over. */
  public static cashAppliedPiasters(input: SalePostingInput): number {
    const cash = input.tenders
      .filter((tender) => tender.tenderType === 'cash')
      .reduce((sum, tender) => sum + tender.amountPiasters, 0);
    return cash - input.changePiasters;
  }

  public static lines(input: SalePostingInput, chart: ChartOfAccounts): JournalLine[] {
    assertPiasters(input.grandTotalPiasters, 'grandTotalPiasters');
    assertPiasters(input.changePiasters, 'changePiasters');
    assertPiasters(input.taxTotalPiasters, 'taxTotalPiasters');
    assertPiasters(input.discountTotalPiasters, 'discountTotalPiasters');
    assertPiasters(input.costTotalPiasters, 'costTotalPiasters');
    if (input.changePiasters < 0) {
      throw new AccountingError('SALE_POSTING_MISMATCH', 'Change cannot be negative.', {
        changePiasters: input.changePiasters,
      });
    }

    // Tenders are grouped by the account they land in: two wallets paid in one
    // sale are one line in the ledger, and the detail stays on the sale.
    const byRole = new Map<AccountRole, number>();
    for (const tender of input.tenders) {
      assertPiasters(tender.amountPiasters, `tender:${tender.tenderType}`);
      if (tender.amountPiasters === 0) continue;
      const role = TENDER_ACCOUNT[tender.tenderType];
      if (!role) {
        throw new AccountingError(
          'SALE_POSTING_MISMATCH',
          `The ledger has no account for the tender "${String(tender.tenderType)}".`,
          { tenderType: String(tender.tenderType) },
        );
      }
      byRole.set(role, (byRole.get(role) ?? 0) + tender.amountPiasters);
    }

    // The change leaves the drawer, never the bank or a wallet: only cash may be
    // over-tendered, so this subtraction can only touch the cash line.
    const cashTendered = byRole.get('cash') ?? 0;
    if (input.changePiasters > cashTendered) {
      throw new AccountingError(
        'SALE_POSTING_MISMATCH',
        `The sale records ${input.changePiasters} piasters of change but only ${cashTendered} piasters of cash were tendered.`,
        { changePiasters: input.changePiasters, cashTendered },
      );
    }
    if (cashTendered > 0) byRole.set('cash', cashTendered - input.changePiasters);

    const appliedTotal = [...byRole.values()].reduce((sum, amount) => sum + amount, 0);
    if (appliedTotal !== input.grandTotalPiasters) {
      throw new AccountingError(
        'SALE_POSTING_MISMATCH',
        `The tenders settle ${appliedTotal} piasters against a sale total of ${input.grandTotalPiasters}. The sale and its payment disagree, so nothing is posted.`,
        { appliedTotal, grandTotalPiasters: input.grandTotalPiasters },
      );
    }

    const lines: JournalLine[] = [];
    const memo = input.invoiceNumber ? `فاتورة ${input.invoiceNumber}` : `بيع ${input.clientTxnId}`;

    for (const [role, amount] of byRole) {
      if (amount <= 0) continue;
      const account = chart.requireRole(role, role === 'cash' ? input.branchId : null);
      chart.requirePostable(account.id);
      lines.push(
        JournalLine.debit({
          accountId: account.id,
          accountCode: account.code,
          accountName: account.name,
          amountPiasters: amount,
          description: memo,
        }),
      );
    }

    const netRevenue = input.subtotalPiasters - input.discountTotalPiasters;
    if (netRevenue < 0) {
      throw new AccountingError(
        'SALE_POSTING_MISMATCH',
        `Discounts (${input.discountTotalPiasters}) exceed the subtotal (${input.subtotalPiasters}).`,
        { subtotalPiasters: input.subtotalPiasters, discountTotalPiasters: input.discountTotalPiasters },
      );
    }
    if (netRevenue > 0) {
      const revenue = chart.requireRole('revenue_sales');
      lines.push(
        JournalLine.credit({
          accountId: revenue.id,
          accountCode: revenue.code,
          accountName: revenue.name,
          amountPiasters: netRevenue,
          description: memo,
        }),
      );
    }
    if (input.taxTotalPiasters > 0) {
      const vat = chart.requireRole('vat_output');
      lines.push(
        JournalLine.credit({
          accountId: vat.id,
          accountCode: vat.code,
          accountName: vat.name,
          amountPiasters: input.taxTotalPiasters,
          description: memo,
        }),
      );
    }
    if (input.costTotalPiasters > 0) {
      const cogs = chart.requireRole('cogs');
      const inventory = chart.requireRole('inventory');
      lines.push(
        JournalLine.debit({
          accountId: cogs.id,
          accountCode: cogs.code,
          accountName: cogs.name,
          amountPiasters: input.costTotalPiasters,
          description: memo,
        }),
        JournalLine.credit({
          accountId: inventory.id,
          accountCode: inventory.code,
          accountName: inventory.name,
          amountPiasters: input.costTotalPiasters,
          description: memo,
        }),
      );
    }

    const debits = lines.reduce((sum, line) => sum + line.debitPiasters, 0);
    const credits = lines.reduce((sum, line) => sum + line.creditPiasters, 0);
    if (debits !== credits) {
      throw new AccountingError(
        'SALE_POSTING_MISMATCH',
        `The sale would post ${debits} debited against ${credits} credited.`,
        { debits, credits },
      );
    }
    return lines;
  }

  public static memo(input: SalePostingInput): string {
    return input.invoiceNumber
      ? `فاتورة ضريبية ${input.invoiceNumber}`
      : `فاتورة بيع ${input.clientTxnId}`;
  }
}
