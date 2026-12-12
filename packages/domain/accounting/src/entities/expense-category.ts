import { Identifier } from '@packages/shared-kernel';
import { AccountingError } from '../errors';

export interface ExpenseCategoryProps {
  id: string;
  companyId: string;
  name: string;
  nameEn: string | null;
  /** The account a voucher in this category posts against. */
  accountId: string;
  isSystem: boolean;
  createdAt: string;
}

/**
 * A kind of spending the owner can name and extend (مستلزمات، رواتب، سلف...).
 *
 * The category is a shortcut to an account, not a second accounting model: what
 * it decides is which account a payment voucher debits. That is why a category
 * can point at an asset account as well as an expense one: an advance on salary
 * is money the shop will get back, and booking it as an expense would overstate
 * spending twice over.
 */
export class ExpenseCategory {
  public readonly id: string;
  public readonly companyId: string;
  public readonly name: string;
  public readonly nameEn: string | null;
  public readonly accountId: string;
  public readonly isSystem: boolean;
  public readonly createdAt: string;

  private constructor(props: ExpenseCategoryProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this.name = props.name;
    this.nameEn = props.nameEn;
    this.accountId = props.accountId;
    this.isSystem = props.isSystem;
    this.createdAt = props.createdAt;
  }

  public static create(input: {
    id?: string;
    companyId: string;
    name: string;
    nameEn?: string | null;
    accountId: string;
    isSystem?: boolean;
    now?: string;
  }): ExpenseCategory {
    const name = input.name.trim();
    if (name === '') {
      throw new AccountingError('ACCOUNT_NAME_REQUIRED', 'A category needs a name.');
    }
    if (input.accountId.trim() === '') {
      throw new AccountingError('ACCOUNT_NOT_FOUND', 'A category has to name the account it posts to.');
    }
    return new ExpenseCategory({
      id: input.id ?? Identifier.generate(),
      companyId: input.companyId,
      name,
      nameEn: input.nameEn?.trim() ? input.nameEn.trim() : null,
      accountId: input.accountId,
      isSystem: input.isSystem ?? false,
      createdAt: input.now ?? new Date().toISOString(),
    });
  }

  public static reconstitute(props: ExpenseCategoryProps): ExpenseCategory {
    return new ExpenseCategory(props);
  }

  public toProps(): ExpenseCategoryProps {
    return {
      id: this.id,
      companyId: this.companyId,
      name: this.name,
      nameEn: this.nameEn,
      accountId: this.accountId,
      isSystem: this.isSystem,
      createdAt: this.createdAt,
    };
  }
}
