import type {
  AccountRepository,
  AccountingAuditPort,
  AccountingClock,
  ExpenseCategoryRepository,
  JournalEntryRepository,
  VoucherNumberAllocator,
  VoucherRepository,
} from '../ports';
import { SYSTEM_CLOCK } from '../ports';
import {
  issueVoucher,
  type IssuedVoucher,
  type IssueVoucherInput,
  type VoucherDeps,
} from './voucher-issue';

export type IssuePaymentVoucherInput = Omit<IssueVoucherInput, 'kind'>;

/**
 * سند صرف: money going out.
 *
 * Supplies, salaries, an advance, the rent. It debits what the money was spent on
 * and credits the drawer, so the cash book and the expense report are two views of
 * the same posting rather than two calculations that have to agree.
 */
export class IssuePaymentVoucher {
  private readonly deps: VoucherDeps;

  constructor(
    accounts: AccountRepository,
    entries: JournalEntryRepository,
    vouchers: VoucherRepository,
    numbers: VoucherNumberAllocator,
    categories: ExpenseCategoryRepository,
    audit: AccountingAuditPort | null = null,
    clock: AccountingClock = SYSTEM_CLOCK,
  ) {
    this.deps = { accounts, entries, vouchers, numbers, categories, audit, clock };
  }

  public async execute(input: IssuePaymentVoucherInput): Promise<IssuedVoucher> {
    return issueVoucher(this.deps, 'payment', input);
  }
}
