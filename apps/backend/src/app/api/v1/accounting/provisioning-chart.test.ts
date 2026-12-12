/**
 * A fresh tenant, from birth to its first sale, with no manual step in between.
 *
 * The owner's loop found the hole: provisioning created a company, a branch and a
 * user, and the accounts screen then said there was no chart, with the only route
 * that creates one demanding a branch id nothing returned. This walks the path a
 * new shop walks: provision, read the chart, post a sale, read the trial balance.
 *
 * Storage is in memory; the use cases are the real ones.
 */
import { describe, expect, it } from 'vitest';
import { ProvisionTenant } from '@packages/application-identity';
import { ScryptPasswordHasher } from '../../../../lib/password';
import type { TenantProvisioningPorts } from '@packages/application-identity';
import {
  GetChartOfAccounts,
  GetTrialBalance,
  PostSaleToLedger,
  SeedChartOfAccounts,
} from '@packages/application-accounting';

type SalePostingInput = Parameters<PostSaleToLedger['post']>[0];
import {
  InMemoryAccountRepository,
  InMemoryExpenseCategoryRepository,
  InMemoryJournalEntryRepository,
} from '../../../../../../../packages/application/accounting/src/accounting.test-support';

describe('a freshly provisioned tenant', () => {
  it('is born with its chart, and its first sale posts against it', async () => {
    const accounts = new InMemoryAccountRepository();
    const entries = new InMemoryJournalEntryRepository();
    const categories = new InMemoryExpenseCategoryRepository();
    const seeder = new SeedChartOfAccounts(accounts, categories);
    const seeded: Array<{ companyId: string; branchId: string }> = [];

    const ports: TenantProvisioningPorts = {
      isSlugTaken: async () => false,
      saveCompany: async () => undefined,
      saveBranch: async () => undefined,
      createPermissions: async (_companyId, codes) =>
        new Map(codes.map((code, index) => [code, `permission-${index}`])),
      saveRole: async () => undefined,
      saveUser: async () => undefined,
      assignRole: async () => undefined,
      startTrial: async () => undefined,
      // The port the backend implements with MongoTenantProvisioning.
      seedChart: async (input) => {
        await seeder.execute(input);
        seeded.push({ companyId: input.companyId, branchId: input.branchId });
      },
    };

    const provisioned = await new ProvisionTenant(ports, new ScryptPasswordHasher()).execute({
      name: 'متجر الشرق',
      slug: 'al-sharq',
      owner: { email: 'owner@example.com', name: 'شريف', password: 'a-long-password' },
      businessType: 'grocery',
    });
    expect(provisioned.isOk()).toBe(true);
    if (provisioned.isFail()) return;
    const companyId = provisioned.getValue().tenant.companyId;
    expect(seeded).toHaveLength(1);

    // No manual step: the chart is already there and already seeded.
    const view = await new GetChartOfAccounts(accounts, categories).execute({ companyId });
    expect(view.seeded).toBe(true);
    expect(view.accounts.length).toBeGreaterThan(20);
    expect(view.categories.length).toBeGreaterThan(5);
    const cashAccount = view.accounts.find((account) => account.role === 'cash');
    expect(cashAccount).toBeDefined();
    expect(cashAccount?.branchId).toBe(provisioned.getValue().branch.branchId);
    expect(seeded[0].branchId).toBe(provisioned.getValue().branch.branchId);

    // The first sale posts against that chart without anybody setting anything up.
    const sale: SalePostingInput = {
      companyId,
      branchId: seeded[0].branchId,
      orderId: 'order-1',
      clientTxnId: 'txn-1',
      invoiceNumber: 'INV-000001',
      occurredAt: '2026-12-12T10:00:00.000Z',
      subtotalPiasters: 15000,
      discountTotalPiasters: 0,
      taxTotalPiasters: 0,
      grandTotalPiasters: 15000,
      tenderedPiasters: 20000,
      changePiasters: 5000,
      costTotalPiasters: 0,
      tenders: [{ tenderType: 'cash', amountPiasters: 20000 }],
      cashierId: 'owner-1',
    };
    const posted = await new PostSaleToLedger(accounts, entries).post(sale);
    expect(posted.posted).toBe(true);
    expect(posted.cashAppliedPiasters).toBe(15000);

    const trial = await new GetTrialBalance(accounts, entries).execute({
      companyId,
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.999Z',
    });
    expect(trial.balanced).toBe(true);
    const drawer = trial.rows.find((row) => row.accountId === cashAccount?.id);
    expect(drawer?.closingSignedPiasters).toBe(15000);
  });
});
