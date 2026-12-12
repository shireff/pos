/**
 * One wiring point for the books, in the shape `e-invoicing-deps.ts` already uses.
 *
 * Route handlers ask for the deps instead of constructing repositories, which is
 * also what lets the route tests run without a database: they swap this object for
 * in-memory fakes with `setAccountingDepsForTests`.
 */
import {
  CreateAccount,
  GetCashBook,
  GetChartOfAccounts,
  GetExpenseReport,
  GetShiftCashPosition,
  GetTrialBalance,
  IssuePaymentVoucher,
  IssueReceiptVoucher,
  ListVouchers,
  PostLedgerEntry,
  PostPurchaseToLedger,
  PostSaleToLedger,
  UndoPosting,
  ReverseVoucher,
  SeedChartOfAccounts,
  SYSTEM_CLOCK,
  type AccountRepository,
  type AccountingAuditEntry,
  type AccountingAuditPort,
  type ExpenseCategoryRepository,
  type JournalEntryRepository,
  type PurchaseLedgerPort,
  type SaleLedgerPort,
  type VoucherNumberAllocator,
  type VoucherRepository,
} from '@packages/application-accounting';
import {
  MongoAccountRepository,
  MongoExpenseCategoryRepository,
  MongoJournalEntryRepository,
  MongoVoucherNumberAllocator,
  MongoVoucherRepository,
} from '@packages/infrastructure-mongodb';
import { recordAuditEntryFor } from './audit-log';

/**
 * The books' entries in the tenant audit trail.
 *
 * The identity comes from the caller the use case already verified, never from the
 * request body, and only the facts of the movement are recorded: no account
 * balances, no party details beyond the voucher number.
 */
const auditPort: AccountingAuditPort = {
  record: async (entry: AccountingAuditEntry) => {
    await recordAuditEntryFor(
      { companyId: entry.companyId, actorUserId: entry.actorUserId },
      {
        actionCode: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        after: entry.detail,
      },
    );
  },
};

export interface AccountingDeps {
  accounts: AccountRepository;
  entries: JournalEntryRepository;
  vouchers: VoucherRepository;
  numbers: VoucherNumberAllocator;
  categories: ExpenseCategoryRepository;
  saleLedger: SaleLedgerPort;
  purchaseLedger: PurchaseLedgerPort;
  postEntry: PostLedgerEntry;
  /** Undoes a posting whose document was refused, so no ledger line stands alone. */
  undoPosting: UndoPosting;
  seedChart: SeedChartOfAccounts;
  createAccount: CreateAccount;
  receiptVoucher: IssueReceiptVoucher;
  paymentVoucher: IssuePaymentVoucher;
  reverseVoucher: ReverseVoucher;
  chart: GetChartOfAccounts;
  trialBalance: GetTrialBalance;
  cashBook: GetCashBook;
  expenseReport: GetExpenseReport;
  shiftCash: GetShiftCashPosition;
  listVouchers: ListVouchers;
}

function build(): AccountingDeps {
  const accounts = new MongoAccountRepository();
  const entries = new MongoJournalEntryRepository();
  const vouchers = new MongoVoucherRepository();
  const numbers = new MongoVoucherNumberAllocator();
  const categories = new MongoExpenseCategoryRepository();
  return {
    accounts,
    entries,
    vouchers,
    numbers,
    categories,
    saleLedger: new PostSaleToLedger(accounts, entries, SYSTEM_CLOCK),
    purchaseLedger: new PostPurchaseToLedger(accounts, entries, SYSTEM_CLOCK),
    postEntry: new PostLedgerEntry(entries, SYSTEM_CLOCK),
    undoPosting: new UndoPosting(entries, SYSTEM_CLOCK),
    seedChart: new SeedChartOfAccounts(accounts, categories, auditPort, SYSTEM_CLOCK),
    createAccount: new CreateAccount(accounts, auditPort, SYSTEM_CLOCK),
    receiptVoucher: new IssueReceiptVoucher(accounts, entries, vouchers, numbers, categories, auditPort, SYSTEM_CLOCK),
    paymentVoucher: new IssuePaymentVoucher(accounts, entries, vouchers, numbers, categories, auditPort, SYSTEM_CLOCK),
    reverseVoucher: new ReverseVoucher(accounts, entries, vouchers, numbers, categories, auditPort, SYSTEM_CLOCK),
    chart: new GetChartOfAccounts(accounts, categories),
    trialBalance: new GetTrialBalance(accounts, entries),
    cashBook: new GetCashBook(accounts, entries),
    expenseReport: new GetExpenseReport(accounts, categories, entries),
    shiftCash: new GetShiftCashPosition(accounts, entries),
    listVouchers: new ListVouchers(vouchers),
  };
}

let overrides: Partial<AccountingDeps> | null = null;

export function getAccountingDeps(): AccountingDeps {
  return { ...build(), ...(overrides ?? {}) };
}

/** Test seam: replaces parts of the wiring, or clears the overrides with null. */
export function setAccountingDepsForTests(next: Partial<AccountingDeps> | null): void {
  overrides = next;
}
