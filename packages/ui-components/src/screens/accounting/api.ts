import { ApiEndpoints, buildEndpoint } from '../../platform/endpoints';
import { client } from '../../platform/api-client';

/**
 * The books, as the screen talks to them.
 *
 * Shared like the screen itself: the desktop and the phone call the same endpoints
 * with the same shapes, so the two products cannot drift. Every request is the
 * tenant the session belongs to; no company id is ever sent from here.
 */
export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export interface ChartAccount {
  id: string;
  companyId: string;
  code: string;
  name: string;
  nameEn: string | null;
  type: AccountType;
  parentId: string | null;
  role: string | null;
  branchId: string | null;
  isSystem: boolean;
  isActive: boolean;
}

export interface ChartNode {
  account: ChartAccount;
  children: ChartNode[];
}

export interface ExpenseCategory {
  id: string;
  name: string;
  nameEn: string | null;
  accountId: string;
}

export interface ChartView {
  accounts: ChartAccount[];
  tree: ChartNode[];
  categories: ExpenseCategory[];
  seeded: boolean;
}

export type VoucherKind = 'receipt' | 'payment';

/**
 * A payment that is not an expense: rent paid ahead (116) or a deposit paid (117).
 * Sent instead of a category, never with one.
 */
export type PaymentPurpose = 'prepaid_expense' | 'deposit_paid';

export interface Voucher {
  id: string;
  branchId: string;
  kind: VoucherKind;
  seriesNumber: string;
  occurredAt: string;
  partyName: string;
  amountPiasters: number;
  cashAccountId: string;
  contraAccountId: string;
  expenseCategoryId: string | null;
  description: string;
  status: 'posted' | 'reversed';
  createdByUserId: string;
  approvedByUserId: string;
  journalEntryId: string;
  reversesVoucherId: string | null;
  reversalReason: string | null;
  reversedByVoucherId: string | null;
}

export interface VoucherInput {
  branchId: string;
  amountPiasters: number;
  partyName: string;
  description: string;
  cashAccountId?: string | null;
  contraAccountId?: string | null;
  expenseCategoryId?: string | null;
  purpose?: PaymentPurpose | null;
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: AccountType;
  openingSignedPiasters: number;
  periodDebitPiasters: number;
  periodCreditPiasters: number;
  closingSignedPiasters: number;
}

export interface TrialBalance {
  from: string;
  to: string;
  rows: TrialBalanceRow[];
  totalDebitPiasters: number;
  totalCreditPiasters: number;
  totalClosingDebitPiasters: number;
  totalClosingCreditPiasters: number;
  balanced: boolean;
}

export interface CashBookLine {
  entryId: string;
  entryNumber: string;
  occurredAt: string;
  sourceType: string;
  sourceId: string;
  memo: string;
  inPiasters: number;
  outPiasters: number;
  runningPiasters: number;
}

export interface CashBook {
  accountId: string;
  accountCode: string;
  accountName: string;
  openingPiasters: number;
  totalInPiasters: number;
  totalOutPiasters: number;
  closingPiasters: number;
  lines: CashBookLine[];
}

export interface ExpenseReportRow {
  accountId: string;
  code: string;
  name: string;
  categoryName: string | null;
  netPiasters: number;
  kind: 'expense' | 'advance';
}

export interface ExpenseReport {
  rows: ExpenseReportRow[];
  totalExpensePiasters: number;
  totalAdvancePiasters: number;
}

interface Envelope<T> {
  success: boolean;
  data: T;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await client.get<Envelope<T>>(url);
  return response.data.data;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await client.post<Envelope<T>>(url, body);
  return response.data.data;
}

function period(from: string, to: string): string {
  return `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
}

export const accountingApi = {
  getChart: (): Promise<ChartView> => getJson<ChartView>(ApiEndpoints.AccountingChart),

  seedChart: (branchId: string, branchName?: string): Promise<{ createdAccounts: number }> =>
    postJson(ApiEndpoints.AccountingChartSeed, { branchId, branchName }),

  listVouchers: (branchId?: string): Promise<Voucher[]> => {
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return getJson<Voucher[]>(`${ApiEndpoints.AccountingVouchers}${query}`);
  },

  issueVoucher: (kind: VoucherKind, input: VoucherInput): Promise<{ voucher: Voucher }> =>
    postJson(
      kind === 'receipt' ? ApiEndpoints.AccountingVoucherReceipt : ApiEndpoints.AccountingVoucherPayment,
      input,
    ),

  reverseVoucher: (voucherId: string, reason: string): Promise<{ contra: Voucher }> =>
    postJson(buildEndpoint(ApiEndpoints.AccountingVoucherReverse, { id: voucherId }), { reason }),

  trialBalance: (from: string, to: string): Promise<TrialBalance> =>
    getJson<TrialBalance>(`${ApiEndpoints.AccountingTrialBalance}?${period(from, to)}`),

  cashBook: (from: string, to: string, branchId?: string): Promise<CashBook> =>
    getJson<CashBook>(
      `${ApiEndpoints.AccountingCashBook}?${period(from, to)}${branchId ? `&branchId=${encodeURIComponent(branchId)}` : ''}`,
    ),

  expenses: (from: string, to: string): Promise<ExpenseReport> =>
    getJson<ExpenseReport>(`${ApiEndpoints.AccountingExpenses}?${period(from, to)}`),

  categories: (): Promise<ExpenseCategory[]> => getJson<ExpenseCategory[]>(ApiEndpoints.AccountingExpenseCategories),
};
