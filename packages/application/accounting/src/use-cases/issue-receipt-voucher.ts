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

export type IssueReceiptVoucherInput = Omit<IssueVoucherInput, 'kind'>;

/**
 * سند قبض: money coming in.
 *
 * A receipt is used for money a sale does not cover: a customer settling part of
 * what they owe, the owner putting capital in, a deposit. It debits the drawer or
 * the bank and credits whatever the money came from.
 */
export class IssueReceiptVoucher {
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

  public async execute(input: IssueReceiptVoucherInput): Promise<IssuedVoucher> {
    return issueVoucher(this.deps, 'receipt', input);
  }
}
