import { AccountingError } from '../errors';
import { Account } from '../entities/account';
import type { AccountRole, AccountType } from '../value-objects';

export interface ChartNode {
  account: Account;
  children: ChartNode[];
}

/**
 * The whole chart, loaded, as one thing.
 *
 * Posting rules are properties of the tree, not of a row: "only leaves can be
 * posted to" means nothing to a single account, and checking it in the database
 * would let two writers disagree. So the tree is built once, validated once, and
 * every rule that needs the shape of the chart is asked here.
 */
export class ChartOfAccounts {
  private readonly byId = new Map<string, Account>();
  private readonly byCode = new Map<string, Account>();
  private readonly childrenByParent = new Map<string, Account[]>();

  private constructor(accounts: readonly Account[]) {
    for (const account of accounts) {
      if (this.byCode.has(account.code)) {
        throw new AccountingError(
          'ACCOUNT_CODE_DUPLICATE',
          `Two accounts share the code ${account.code}. A code is how a person finds an account; it has to be unique.`,
          { code: account.code },
        );
      }
      this.byId.set(account.id, account);
      this.byCode.set(account.code, account);
    }
    for (const account of accounts) {
      if (account.parentId === null) continue;
      const parent = this.byId.get(account.parentId);
      if (!parent) {
        throw new AccountingError(
          'ACCOUNT_PARENT_NOT_FOUND',
          `Account ${account.code} names a parent that is not in this chart.`,
          { code: account.code, parentId: account.parentId },
        );
      }
      if (parent.type !== account.type) {
        throw new AccountingError(
          'ACCOUNT_TYPE_MISMATCH',
          `Account ${account.code} is ${account.type} under a ${parent.type} parent. A branch of the tree carries its parent's type.`,
          { code: account.code, type: account.type, parentType: parent.type },
        );
      }
      const siblings = this.childrenByParent.get(account.parentId) ?? [];
      siblings.push(account);
      this.childrenByParent.set(account.parentId, siblings);
    }
  }

  public static of(accounts: readonly Account[]): ChartOfAccounts {
    return new ChartOfAccounts(accounts);
  }

  public get accounts(): readonly Account[] {
    return [...this.byId.values()];
  }

  public findById(id: string): Account | null {
    return this.byId.get(id) ?? null;
  }

  public findByCode(code: string): Account | null {
    return this.byCode.get(code.trim()) ?? null;
  }

  /**
   * The account a system posting goes to.
   *
   * A cash account belongs to a branch, so the branch is part of the lookup: two
   * tills in two shops share a chart but never share a drawer.
   */
  public findByRole(role: AccountRole, branchId?: string | null): Account | null {
    const candidates = this.accounts.filter((account) => account.role === role);
    if (role === 'cash') {
      return candidates.find((account) => account.branchId === (branchId ?? null)) ?? null;
    }
    return candidates[0] ?? null;
  }

  public requireRole(role: AccountRole, branchId?: string | null): Account {
    const account = this.findByRole(role, branchId);
    if (!account) {
      throw new AccountingError(
        'ACCOUNT_ROLE_MISSING',
        `This company's chart has no ${role} account${role === 'cash' ? ' for this branch' : ''}. Seed the chart before posting.`,
        { role, branchId: branchId ?? '' },
      );
    }
    return account;
  }

  public childrenOf(parentId: string): readonly Account[] {
    return this.childrenByParent.get(parentId) ?? [];
  }

  /** A leaf is an account nothing hangs under, and it is the only kind that can be posted to. */
  public isPostable(accountId: string): boolean {
    return this.byId.has(accountId) && this.childrenOf(accountId).length === 0;
  }

  public requirePostable(accountId: string): Account {
    const account = this.byId.get(accountId);
    if (!account) {
      throw new AccountingError('ACCOUNT_NOT_FOUND', `No account with id ${accountId} in this chart.`, {
        accountId,
      });
    }
    if (this.childrenOf(accountId).length > 0) {
      throw new AccountingError(
        'ACCOUNT_NOT_POSTABLE',
        `${account.code} ${account.name} is a heading, not an account to post to. Post to one of the accounts under it.`,
        { accountId, code: account.code },
      );
    }
    if (!account.isActive) {
      throw new AccountingError(
        'ACCOUNT_NOT_POSTABLE',
        `${account.code} ${account.name} is switched off and cannot take new postings.`,
        { accountId, code: account.code },
      );
    }
    return account;
  }

  public leaves(): readonly Account[] {
    return this.accounts.filter((account) => this.isPostable(account.id));
  }

  /**
   * The chart with one more account in it, or a refusal.
   *
   * Returning a new chart rather than mutating keeps the validation honest: the
   * caller cannot end up with an account that was never checked against the tree.
   */
  public add(account: Account): ChartOfAccounts {
    const existing = this.byCode.get(account.code);
    if (existing) {
      throw new AccountingError(
        'ACCOUNT_CODE_DUPLICATE',
        `The code ${account.code} is already used by ${existing.name}.`,
        { code: account.code },
      );
    }
    if (account.parentId !== null && !this.byId.has(account.parentId)) {
      throw new AccountingError('ACCOUNT_PARENT_NOT_FOUND', 'The parent account does not exist.', {
        parentId: account.parentId,
      });
    }
    return ChartOfAccounts.of([...this.accounts, account]);
  }

  public typeOf(accountId: string): AccountType | null {
    return this.byId.get(accountId)?.type ?? null;
  }

  public tree(): ChartNode[] {
    const build = (account: Account): ChartNode => ({
      account,
      children: this.childrenOf(account.id)
        .slice()
        .sort((a, b) => a.code.localeCompare(b.code, 'en'))
        .map(build),
    });
    return this.accounts
      .filter((account) => account.parentId === null)
      .slice()
      .sort((a, b) => a.code.localeCompare(b.code, 'en'))
      .map(build);
  }
}
