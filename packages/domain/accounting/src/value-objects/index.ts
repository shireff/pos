import { AccountingError } from '../errors';
import { assertPiasters } from '../guards';

/**
 * The five kinds of account a shop's books are built from.
 *
 * The type is what makes a balance mean something: an asset grows on the debit
 * side, a liability grows on the credit side, and a report that ignored the type
 * would print a liability as a negative asset.
 */
export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export const ACCOUNT_TYPES: readonly AccountType[] = [
  'asset',
  'liability',
  'equity',
  'revenue',
  'expense',
];

export function isAccountType(value: unknown): value is AccountType {
  return typeof value === 'string' && (ACCOUNT_TYPES as readonly string[]).includes(value);
}

export type NormalBalance = 'debit' | 'credit';

/** Which side increases the account. Assets and expenses grow on the debit side. */
export function normalBalanceOf(type: AccountType): NormalBalance {
  return type === 'asset' || type === 'expense' ? 'debit' : 'credit';
}

/**
 * What a system account is for, independent of its code.
 *
 * The code is the shop's own numbering and can differ between charts; the role is
 * how the till finds the account it must post to. A sale does not know that cash
 * lives at 1111, it knows it needs the cash account of its branch.
 */
export type AccountRole =
  | 'cash'
  | 'bank'
  | 'wallet'
  | 'receivable'
  | 'store_credit_liability'
  | 'payable'
  | 'inventory'
  | 'vat_output'
  | 'vat_input'
  | 'revenue_sales'
  | 'revenue_other'
  | 'cogs'
  | 'capital'
  | 'retained_earnings'
  | 'owner_drawings'
  | 'employee_advances'
  | 'safe'
  | 'sales_returns'
  | 'customer_advances'
  | 'service_revenue'
  | 'purchase_returns'
  | 'discount_received'
  | 'discount_allowed'
  | 'expiry_write_off'
  | 'damage_write_off'
  | 'stock_count_variance'
  | 'payment_fees'
  | 'prepaid_expenses'
  | 'withholding_tax'
  | 'deposits_paid'
  | 'deposits_held'
  /** Goods that left the shop before their invoice: an asset, not a sale yet. */
  | 'goods_delivered_not_invoiced'
  /** Where a drawer that is short or over at closing puts the difference. */
  | 'cash_variance';

export const ACCOUNT_ROLES: readonly AccountRole[] = [
  'cash',
  'bank',
  'wallet',
  'receivable',
  'store_credit_liability',
  'payable',
  'inventory',
  'vat_output',
  'vat_input',
  'revenue_sales',
  'revenue_other',
  'cogs',
  'capital',
  'retained_earnings',
  'owner_drawings',
  'employee_advances',
  'safe',
  'sales_returns',
  'customer_advances',
  'service_revenue',
  'purchase_returns',
  'discount_received',
  'discount_allowed',
  'expiry_write_off',
  'damage_write_off',
  'stock_count_variance',
  'payment_fees',
  'prepaid_expenses',
  'withholding_tax',
  'deposits_paid',
  'deposits_held',
  'goods_delivered_not_invoiced',
  'cash_variance',
];

export function isAccountRole(value: unknown): value is AccountRole {
  return typeof value === 'string' && (ACCOUNT_ROLES as readonly string[]).includes(value);
}

/** The two directions a voucher can move money. */
export type VoucherKind = 'receipt' | 'payment';

export const VOUCHER_KINDS: readonly VoucherKind[] = ['receipt', 'payment'];

export function isVoucherKind(value: unknown): value is VoucherKind {
  return value === 'receipt' || value === 'payment';
}

/**
 * A posted voucher stays posted. It is never edited: a mistake is corrected by a
 * contra voucher that names it, so both halves stay in the book.
 */
export type VoucherStatus = 'posted' | 'reversed';

/** What produced a journal entry. The ledger is the record, not the only record. */
export type JournalSourceType =
  | 'sale'
  | 'sale_reversal'
  /** The contra entry written because the document its original posted for was refused. */
  | 'posting_reversal'
  | 'receipt_voucher'
  | 'payment_voucher'
  | 'shift_open'
  | 'shift_close'
  | 'shift_variance'
  | 'sale_return'
  | 'purchase'
  | 'purchase_return'
  | 'supplier_payment'
  | 'stock_write_off'
  | 'stock_count'
  | 'delivery_note'
  | 'delivered_goods_invoice'
  | 'manual';

/** Which tender settled which part of a sale. Mirrors the till's tender types. */
export type SaleTenderType =
  | 'cash'
  | 'card'
  | 'vodafone_cash'
  | 'orange_cash'
  | 'etisalat_cash'
  | 'we_pay'
  | 'instapay'
  | 'bank_transfer'
  | 'customer_credit'
  | 'store_credit';

export interface JournalLineProps {
  accountId: string;
  /** The code and the name as they were when the line was written. */
  accountCode: string;
  accountName: string | null;
  debitPiasters: number;
  creditPiasters: number;
  description: string | null;
}

/**
 * One side of one account in one entry.
 *
 * Exactly one side carries an amount. A line with both sides filled, or neither,
 * is refused rather than interpreted: a two-sided line is how a book quietly
 * stops balancing.
 */
export class JournalLine {
  private readonly props: JournalLineProps;

  private constructor(props: JournalLineProps) {
    this.props = props;
  }

  public static create(input: {
    accountId: string;
    accountCode: string;
    accountName?: string | null;
    debitPiasters?: number;
    creditPiasters?: number;
    description?: string | null;
  }): JournalLine {
    const debitPiasters = input.debitPiasters ?? 0;
    const creditPiasters = input.creditPiasters ?? 0;
    assertPiasters(debitPiasters, 'debitPiasters');
    assertPiasters(creditPiasters, 'creditPiasters');
    if (debitPiasters < 0 || creditPiasters < 0) {
      throw new AccountingError(
        'ENTRY_LINE_INVALID',
        'A journal line cannot carry a negative amount: the other side is the negative.',
        { debitPiasters, creditPiasters },
      );
    }
    if ((debitPiasters === 0) === (creditPiasters === 0)) {
      throw new AccountingError(
        'ENTRY_LINE_INVALID',
        'A journal line carries exactly one side: a debit or a credit, never both and never neither.',
        { accountId: input.accountId, debitPiasters, creditPiasters },
      );
    }
    if (input.accountId.trim() === '') {
      throw new AccountingError('ENTRY_LINE_INVALID', 'A journal line must name an account.');
    }
    return new JournalLine({
      accountId: input.accountId,
      accountCode: input.accountCode,
      accountName: input.accountName ?? null,
      debitPiasters,
      creditPiasters,
      description: input.description ?? null,
    });
  }

  public static debit(input: {
    accountId: string;
    accountCode: string;
    accountName?: string | null;
    amountPiasters: number;
    description?: string | null;
  }): JournalLine {
    return JournalLine.create({ ...input, debitPiasters: input.amountPiasters, creditPiasters: 0 });
  }

  public static credit(input: {
    accountId: string;
    accountCode: string;
    accountName?: string | null;
    amountPiasters: number;
    description?: string | null;
  }): JournalLine {
    return JournalLine.create({ ...input, debitPiasters: 0, creditPiasters: input.amountPiasters });
  }

  public static reconstitute(props: JournalLineProps): JournalLine {
    return JournalLine.create(props);
  }

  public get accountId(): string {
    return this.props.accountId;
  }

  public get accountCode(): string {
    return this.props.accountCode;
  }

  public get accountName(): string | null {
    return this.props.accountName;
  }

  public get debitPiasters(): number {
    return this.props.debitPiasters;
  }

  public get creditPiasters(): number {
    return this.props.creditPiasters;
  }

  public get description(): string | null {
    return this.props.description;
  }

  /** Positive on the debit side, negative on the credit side. */
  public get signedPiasters(): number {
    return this.props.debitPiasters - this.props.creditPiasters;
  }

  public toProps(): JournalLineProps {
    return { ...this.props };
  }
}
