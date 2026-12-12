import {
  Account,
  ChartOfAccounts,
  type AccountRole,
  type AccountType,
} from '@packages/domain-accounting';
import type { AccountRepository, AccountingAuditPort, AccountingClock } from '../ports';
import { SYSTEM_CLOCK } from '../ports';

export interface CreateAccountInput {
  companyId: string;
  code: string;
  name: string;
  nameEn?: string | null;
  type: AccountType;
  parentId?: string | null;
  role?: AccountRole | null;
  actorUserId?: string | null;
}

/**
 * The owner extending the chart.
 *
 * The new account is checked against the tree before it is written, so the two
 * rules that keep the chart usable cannot be skipped by a second client: codes
 * stay unique, and a child carries its parent's type.
 */
export class CreateAccount {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly audit: AccountingAuditPort | null = null,
    private readonly clock: AccountingClock = SYSTEM_CLOCK,
  ) {}

  public async execute(input: CreateAccountInput): Promise<Account> {
    const existing = await this.accounts.findByCompany(input.companyId);
    const chart = ChartOfAccounts.of(existing);

    if (input.role) {
      const alreadyTaken = chart.findByRole(input.role);
      if (alreadyTaken) {
        throw new Error(
          `The ${input.role} account is already ${alreadyTaken.code} ${alreadyTaken.name}. One posting target per role, or the till would not know where to post.`,
        );
      }
    }

    const account = Account.create({
      companyId: input.companyId,
      code: input.code,
      name: input.name,
      nameEn: input.nameEn ?? null,
      type: input.type,
      parentId: input.parentId ?? null,
      role: input.role ?? null,
      isSystem: Boolean(input.role),
      now: this.clock.now(),
    });

    // Throws on a duplicate code or a missing parent before anything is written.
    chart.add(account);
    await this.accounts.save(account);

    if (this.audit && input.actorUserId) {
      await this.audit.record({
        companyId: input.companyId,
        actorUserId: input.actorUserId,
        action: 'accounting.chart.changed',
        entityType: 'account',
        entityId: account.id,
        detail: { code: account.code, name: account.name, type: account.type },
      });
    }
    return account;
  }
}
