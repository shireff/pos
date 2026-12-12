import { CreditAgeingService, type AgeingResult } from '@packages/domain-crm';

/**
 * The wholesaler's morning question: who owes me, how much, and how late.
 *
 * The ageing comes from the customer's own charges and payments, and it is
 * printed beside the receivable account in the books. Those are two records of
 * the same debt, so the report states the difference between them instead of
 * leaving the owner to notice it. A difference is a finding, not a rounding
 * error: it means a charge went on an account without reaching the ledger, or a
 * posting named a customer the credit ledger never charged.
 */
export interface AgeingEntry {
  customerId: string;
  amountPiasters: number;
  dueDate: string | null;
  occurredAt: string;
}

export interface AgeingCustomer {
  customerId: string;
  name: string;
  creditLimitPiasters: number;
  creditTermsDays: number;
}

export interface AgeingEntrySource {
  /** Every credit entry for the company, oldest first. */
  findForCompany(companyId: string): Promise<ReadonlyArray<AgeingEntry>>;
}

export interface AgeingCustomerDirectory {
  findForCompany(companyId: string, customerIds: ReadonlyArray<string>): Promise<ReadonlyArray<AgeingCustomer>>;
}

export interface ReceivableBalanceSource {
  /** Signed balance of the receivable account at `asOf`, debit positive. */
  receivableBalancePiasters(companyId: string, asOf: string): Promise<number>;
}

export interface CustomerAgeingInput {
  companyId: string;
  /** The day the ageing is read at, ISO. Defaults to now. */
  asOf?: string;
}

export type CustomerAgeingRow = AgeingResult['rows'][number] & {
  customerName: string;
  creditLimitPiasters: number;
  creditTermsDays: number;
  /** How far over the limit this customer stands; 0 while inside it. */
  overLimitPiasters: number;
};

export interface CustomerAgeingOutput {
  asOf: string;
  rows: CustomerAgeingRow[];
  totals: AgeingResult['totals'];
  receivableAccountPiasters: number;
  /** receivable account minus the customers' balances. Non-zero is a finding. */
  differencePiasters: number;
  reconciles: boolean;
}

export class CustomerAgeingReport {
  constructor(
    private readonly entries: AgeingEntrySource,
    private readonly customers: AgeingCustomerDirectory,
    private readonly receivable: ReceivableBalanceSource,
  ) {}

  async execute(input: CustomerAgeingInput): Promise<CustomerAgeingOutput> {
    const asOf = input.asOf ?? new Date().toISOString();
    const entries = await this.entries.findForCompany(input.companyId);
    const ageing = CreditAgeingService.age({ entries, asOf });

    const directory = await this.customers.findForCompany(
      input.companyId,
      ageing.rows.map((row) => row.customerId),
    );
    const byId = new Map(directory.map((c) => [c.customerId, c]));

    const rows: CustomerAgeingRow[] = ageing.rows.map((row) => {
      const customer = byId.get(row.customerId);
      const creditLimitPiasters = customer?.creditLimitPiasters ?? 0;
      return {
        ...row,
        customerName: customer?.name ?? row.customerId,
        creditLimitPiasters,
        creditTermsDays: customer?.creditTermsDays ?? 0,
        overLimitPiasters: Math.max(0, row.balancePiasters - creditLimitPiasters),
      };
    });

    const receivableAccountPiasters = await this.receivable.receivableBalancePiasters(
      input.companyId,
      asOf,
    );
    const differencePiasters = receivableAccountPiasters - ageing.totals.balancePiasters;

    return {
      asOf,
      rows,
      totals: ageing.totals,
      receivableAccountPiasters,
      differencePiasters,
      reconciles: differencePiasters === 0,
    };
  }
}
