/**
 * Why an accounting operation was refused.
 *
 * A code rather than a message alone, because the same refusal is shown in three
 * places (the API, the desktop and the phone) and each has to explain it in its
 * own words. The codes are stable: a screen keys off them.
 */
export type AccountingErrorCode =
  | 'ACCOUNT_CODE_DUPLICATE'
  | 'ACCOUNT_CODE_INVALID'
  | 'ACCOUNT_NAME_REQUIRED'
  | 'ACCOUNT_PARENT_NOT_FOUND'
  | 'ACCOUNT_TYPE_MISMATCH'
  | 'ACCOUNT_NOT_FOUND'
  | 'ACCOUNT_NOT_POSTABLE'
  | 'ACCOUNT_ROLE_MISSING'
  | 'ACCOUNT_ROLE_INVALID'
  | 'ENTRY_UNBALANCED'
  | 'ENTRY_LINES_TOO_FEW'
  | 'ENTRY_LINE_INVALID'
  | 'ENTRY_AMOUNT_NOT_INTEGER'
  | 'ENTRY_MEMO_REQUIRED'
  | 'ENTRY_ALREADY_REVERSED'
  | 'VOUCHER_AMOUNT_INVALID'
  | 'VOUCHER_PARTY_REQUIRED'
  | 'VOUCHER_APPROVER_REQUIRED'
  | 'VOUCHER_ACCOUNTS_SAME'
  | 'VOUCHER_ALREADY_REVERSED'
  | 'VOUCHER_REASON_REQUIRED'
  | 'SALE_POSTING_MISMATCH';

export class AccountingError extends Error {
  public readonly code: AccountingErrorCode;
  public readonly details: Readonly<Record<string, number | string>>;

  constructor(
    code: AccountingErrorCode,
    message: string,
    details: Readonly<Record<string, number | string>> = {},
  ) {
    super(message);
    this.name = 'AccountingError';
    this.code = code;
    this.details = details;
  }
}
