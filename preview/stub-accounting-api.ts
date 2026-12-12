/* Sample books for the preview harness: the same shapes the screen expects. */
const cash = {
  id: 'acc-cash', companyId: 'c1', code: '1101', name: 'الخزينة', nameEn: 'Cash',
  type: 'asset', parentId: null, role: 'cash', branchId: 'b1', isSystem: true, isActive: true,
};
const supplies = {
  id: 'acc-sup', companyId: 'c1', code: '5201', name: 'مستلزمات', nameEn: 'Supplies',
  type: 'expense', parentId: null, role: 'expense', branchId: null, isSystem: false, isActive: true,
};
const chart = {
  accounts: [cash, supplies],
  tree: [{ account: cash, children: [] }, { account: supplies, children: [] }],
  categories: [{ id: 'cat-1', name: 'مستلزمات', nameEn: 'Supplies', accountId: 'acc-sup' }],
  seeded: true,
};
const vouchers = [
  {
    id: 'v1', branchId: 'b1', kind: 'payment', seriesNumber: 'PV-000002', occurredAt: '2026-12-12T10:15:00.000Z',
    partyName: 'مكتبة النور', amountPiasters: 6000, cashAccountId: 'acc-cash', contraAccountId: 'acc-sup',
    expenseCategoryId: 'cat-1', description: 'مستلزمات', status: 'posted',
  },
  {
    id: 'v2', branchId: 'b1', kind: 'receipt', seriesNumber: 'RV-000001', occurredAt: '2026-12-12T09:05:00.000Z',
    partyName: 'أحمد محمود', amountPiasters: 25000, cashAccountId: 'acc-cash', contraAccountId: 'acc-sup',
    expenseCategoryId: null, description: 'تحصيل من عميل', status: 'posted',
  },
];

export const accountingApi = {
  getChart: async () => chart,
  seedChart: async () => ({ createdAccounts: 0 }),
  listVouchers: async () => vouchers,
  issueVoucher: async () => ({ voucher: vouchers[0] }),
  reverseVoucher: async () => ({ contra: vouchers[0] }),
  trialBalance: async () => ({ rows: [], totalDebitPiasters: 0, totalCreditPiasters: 0 }) as never,
  cashBook: async () => ({ rows: [], openingPiasters: 0, closingPiasters: 0 }) as never,
  expenses: async () => ({ rows: [], totalPiasters: 0 }) as never,
};
