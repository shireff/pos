import { Identifier } from '@packages/shared-kernel';
import { AccountingError } from '../errors';
import {
  isAccountRole,
  isAccountType,
  normalBalanceOf,
  type AccountRole,
  type AccountType,
  type NormalBalance,
} from '../value-objects';

/**
 * A code as a shop writes it: digits, optionally in dotted levels (1111, 1111.2,
 * 52.1). Nothing else, because the code is read aloud on the phone and typed on a
 * keypad, and a code with a space in it is a code that gets mistyped.
 */
const ACCOUNT_CODE_PATTERN = /^[0-9]+(\.[0-9]+)*$/;

export interface AccountProps {
  id: string;
  companyId: string;
  code: string;
  name: string;
  nameEn: string | null;
  type: AccountType;
  parentId: string | null;
  role: AccountRole | null;
  /** Set on a branch's own cash account, and on nothing else. */
  branchId: string | null;
  isSystem: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * One line of the chart of accounts.
 *
 * The account is a place to post to, not a running total: its balance is the sum
 * of the journal lines that name it, and nothing writes a balance field. That is
 * what keeps a re-opened month honest.
 */
export class Account {
  public readonly id: string;
  public readonly companyId: string;
  public readonly code: string;
  public readonly name: string;
  public readonly nameEn: string | null;
  public readonly type: AccountType;
  public readonly parentId: string | null;
  public readonly role: AccountRole | null;
  public readonly branchId: string | null;
  public readonly isSystem: boolean;
  public readonly isActive: boolean;
  public readonly createdAt: string;
  public readonly updatedAt: string;

  private constructor(props: AccountProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this.code = props.code;
    this.name = props.name;
    this.nameEn = props.nameEn;
    this.type = props.type;
    this.parentId = props.parentId;
    this.role = props.role;
    this.branchId = props.branchId;
    this.isSystem = props.isSystem;
    this.isActive = props.isActive;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
  }

  public get normalBalance(): NormalBalance {
    return normalBalanceOf(this.type);
  }

  public static create(input: {
    id?: string;
    companyId: string;
    code: string;
    name: string;
    nameEn?: string | null;
    type: AccountType;
    parentId?: string | null;
    role?: AccountRole | null;
    branchId?: string | null;
    isSystem?: boolean;
    isActive?: boolean;
    now?: string;
  }): Account {
    const code = input.code.trim();
    if (!ACCOUNT_CODE_PATTERN.test(code)) {
      throw new AccountingError(
        'ACCOUNT_CODE_INVALID',
        `An account code is digits, optionally in dotted levels, got "${input.code}"`,
        { code: input.code },
      );
    }
    const name = input.name.trim();
    if (name === '') {
      throw new AccountingError('ACCOUNT_NAME_REQUIRED', 'An account needs a name to be read by.');
    }
    if (!isAccountType(input.type)) {
      throw new AccountingError('ACCOUNT_TYPE_MISMATCH', `Unknown account type "${String(input.type)}"`);
    }
    const role = input.role ?? null;
    if (role !== null && !isAccountRole(role)) {
      throw new AccountingError('ACCOUNT_ROLE_INVALID', `Unknown account role "${String(role)}"`);
    }
    const now = input.now ?? new Date().toISOString();
    return new Account({
      id: input.id ?? Identifier.generate(),
      companyId: input.companyId,
      code,
      name,
      nameEn: input.nameEn?.trim() ? input.nameEn.trim() : null,
      type: input.type,
      parentId: input.parentId ?? null,
      role,
      // A role belongs to a system account. A shop can rename the account, but a
      // second account cannot claim the same role: the till posts to one cash
      // account per branch and one sales revenue account per company.
      branchId: input.branchId ?? null,
      isSystem: input.isSystem ?? false,
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    });
  }

  public static reconstitute(props: AccountProps): Account {
    return new Account(props);
  }

  public withBranch(branchId: string | null): Account {
    return new Account({ ...this.toProps(), branchId, updatedAt: new Date().toISOString() });
  }

  public renamed(name: string, nameEn: string | null): Account {
    const trimmed = name.trim();
    if (trimmed === '') {
      throw new AccountingError('ACCOUNT_NAME_REQUIRED', 'An account needs a name to be read by.');
    }
    return new Account({
      ...this.toProps(),
      name: trimmed,
      nameEn: nameEn?.trim() ? nameEn.trim() : null,
      updatedAt: new Date().toISOString(),
    });
  }

  public toProps(): AccountProps {
    return {
      id: this.id,
      companyId: this.companyId,
      code: this.code,
      name: this.name,
      nameEn: this.nameEn,
      type: this.type,
      parentId: this.parentId,
      role: this.role,
      branchId: this.branchId,
      isSystem: this.isSystem,
      isActive: this.isActive,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}
