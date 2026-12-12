import type { AccountRole, AccountType } from '../value-objects';

/**
 * The chart a new shop starts from.
 *
 * It is the ordinary Egyptian retail chart, in Arabic with an English second
 * name, and it is deliberately shallow: a shopkeeper reads it top to bottom and
 * recognises every line. The owner extends it; nothing here is a rule, it is a
 * starting point that already balances.
 *
 * The codes are digits in levels (1, 11, 111, 1111) the way the chart is drawn on
 * paper. A branch's drawer is a leaf under 1111, one per branch, created when the
 * branch is set up: two tills never share a cash account.
 */
export interface DefaultAccountDefinition {
  code: string;
  name: string;
  nameEn: string;
  type: AccountType;
  parentCode: string | null;
  role: AccountRole | null;
}

export const CASH_PARENT_CODE = '1111';

export const DEFAULT_CHART: readonly DefaultAccountDefinition[] = [
  { code: '1', name: 'الأصول', nameEn: 'Assets', type: 'asset', parentCode: null, role: null },
  { code: '11', name: 'الأصول المتداولة', nameEn: 'Current assets', type: 'asset', parentCode: '1', role: null },
  { code: '111', name: 'النقدية وما يعادلها', nameEn: 'Cash and equivalents', type: 'asset', parentCode: '11', role: null },
  { code: '1111', name: 'الخزينة', nameEn: 'Cash on hand', type: 'asset', parentCode: '111', role: null },
  { code: '1112', name: 'البنك', nameEn: 'Bank', type: 'asset', parentCode: '111', role: 'bank' },
  { code: '1114', name: 'الخزنة الرئيسية', nameEn: 'Safe', type: 'asset', parentCode: '111', role: 'safe' },
  { code: '1113', name: 'المحافظ الإلكترونية', nameEn: 'Mobile wallets', type: 'asset', parentCode: '111', role: 'wallet' },
  { code: '112', name: 'العملاء (مدينون)', nameEn: 'Customers receivable', type: 'asset', parentCode: '11', role: 'receivable' },
  { code: '113', name: 'المخزون', nameEn: 'Inventory', type: 'asset', parentCode: '11', role: 'inventory' },
  { code: '114', name: 'سلف الموظفين', nameEn: 'Employee advances', type: 'asset', parentCode: '11', role: 'employee_advances' },
  { code: '115', name: 'ضريبة القيمة المضافة على المشتريات', nameEn: 'VAT on purchases', type: 'asset', parentCode: '11', role: 'vat_input' },
  { code: '116', name: 'مصروفات مدفوعة مقدماً', nameEn: 'Prepaid expenses', type: 'asset', parentCode: '11', role: 'prepaid_expenses' },
  { code: '117', name: 'أمانات مدفوعة', nameEn: 'Deposits paid', type: 'asset', parentCode: '11', role: 'deposits_paid' },
  {
    code: '118',
    name: 'بضاعة مسلمة ولم تُفوتر',
    nameEn: 'Goods delivered not invoiced',
    type: 'asset',
    parentCode: '11',
    role: 'goods_delivered_not_invoiced',
  },
  { code: '12', name: 'الأصول الثابتة', nameEn: 'Fixed assets', type: 'asset', parentCode: '1', role: null },
  { code: '121', name: 'أصول ثابتة', nameEn: 'Fixed assets', type: 'asset', parentCode: '12', role: null },

  { code: '2', name: 'الالتزامات', nameEn: 'Liabilities', type: 'liability', parentCode: null, role: null },
  { code: '21', name: 'الالتزامات المتداولة', nameEn: 'Current liabilities', type: 'liability', parentCode: '2', role: null },
  { code: '211', name: 'الموردون (دائنون)', nameEn: 'Suppliers payable', type: 'liability', parentCode: '21', role: 'payable' },
  { code: '212', name: 'ضريبة القيمة المضافة المستحقة', nameEn: 'VAT payable', type: 'liability', parentCode: '21', role: 'vat_output' },
  { code: '213', name: 'أرصدة عملاء دائنة (رصيد المتجر)', nameEn: 'Customer store credit', type: 'liability', parentCode: '21', role: 'store_credit_liability' },
  { code: '214', name: 'رواتب مستحقة', nameEn: 'Salaries payable', type: 'liability', parentCode: '21', role: null },
  { code: '215', name: 'دفعات مقدمة من العملاء', nameEn: 'Customer advances', type: 'liability', parentCode: '21', role: 'customer_advances' },
  { code: '216', name: 'ضريبة خصم وإضافة', nameEn: 'Withholding tax', type: 'liability', parentCode: '21', role: 'withholding_tax' },
  { code: '217', name: 'أمانات محتجزة', nameEn: 'Deposits held', type: 'liability', parentCode: '21', role: 'deposits_held' },

  { code: '3', name: 'حقوق الملكية', nameEn: 'Equity', type: 'equity', parentCode: null, role: null },
  { code: '31', name: 'رأس المال', nameEn: 'Capital', type: 'equity', parentCode: '3', role: 'capital' },
  { code: '32', name: 'الأرباح المحتجزة', nameEn: 'Retained earnings', type: 'equity', parentCode: '3', role: 'retained_earnings' },
  { code: '33', name: 'مسحوبات المالك', nameEn: 'Owner drawings', type: 'equity', parentCode: '3', role: 'owner_drawings' },

  { code: '4', name: 'الإيرادات', nameEn: 'Revenue', type: 'revenue', parentCode: null, role: null },
  { code: '41', name: 'إيرادات المبيعات', nameEn: 'Sales revenue', type: 'revenue', parentCode: '4', role: 'revenue_sales' },
  { code: '42', name: 'إيرادات أخرى', nameEn: 'Other revenue', type: 'revenue', parentCode: '4', role: 'revenue_other' },
  { code: '43', name: 'مردودات المبيعات', nameEn: 'Sales returns', type: 'revenue', parentCode: '4', role: 'sales_returns' },
  { code: '44', name: 'إيرادات الخدمات', nameEn: 'Service revenue', type: 'revenue', parentCode: '4', role: 'service_revenue' },

  { code: '5', name: 'المصروفات', nameEn: 'Expenses', type: 'expense', parentCode: null, role: null },
  { code: '45', name: 'مردودات المشتريات', nameEn: 'Purchase returns', type: 'asset', parentCode: '11', role: 'purchase_returns' },
  { code: '46', name: 'خصم مكتسب', nameEn: 'Discount received', type: 'expense', parentCode: '5', role: 'discount_received' },
  { code: '51', name: 'تكلفة البضاعة المباعة', nameEn: 'Cost of goods sold', type: 'expense', parentCode: '5', role: 'cogs' },
  { code: '53', name: 'هالك وتلف المخزون', nameEn: 'Stock written off', type: 'expense', parentCode: '5', role: null },
  { code: '531', name: 'هالك صلاحية', nameEn: 'Expiry write-off', type: 'expense', parentCode: '53', role: 'expiry_write_off' },
  { code: '532', name: 'تلف', nameEn: 'Damage write-off', type: 'expense', parentCode: '53', role: 'damage_write_off' },
  { code: '54', name: 'فروق الجرد', nameEn: 'Stock count variance', type: 'expense', parentCode: '5', role: 'stock_count_variance' },
  { code: '55', name: 'عمولات الدفع الإلكتروني', nameEn: 'Payment fees', type: 'expense', parentCode: '5', role: 'payment_fees' },
  { code: '56', name: 'خصم مسموح به', nameEn: 'Discount allowed', type: 'expense', parentCode: '5', role: 'discount_allowed' },
  { code: '52', name: 'مصروفات تشغيلية', nameEn: 'Operating expenses', type: 'expense', parentCode: '5', role: null },
  { code: '521', name: 'مستلزمات', nameEn: 'Supplies', type: 'expense', parentCode: '52', role: null },
  { code: '522', name: 'رواتب وأجور', nameEn: 'Salaries and wages', type: 'expense', parentCode: '52', role: null },
  { code: '523', name: 'إيجار', nameEn: 'Rent', type: 'expense', parentCode: '52', role: null },
  { code: '524', name: 'كهرباء ومياه', nameEn: 'Utilities', type: 'expense', parentCode: '52', role: null },
  { code: '525', name: 'صيانة', nameEn: 'Maintenance', type: 'expense', parentCode: '52', role: null },
  { code: '526', name: 'نقل ومواصلات', nameEn: 'Transport', type: 'expense', parentCode: '52', role: null },
  { code: '527', name: 'مصروفات أخرى', nameEn: 'Other expenses', type: 'expense', parentCode: '52', role: null },
  {
    code: '528',
    name: 'فروق الخزينة (عجز / زيادة)',
    nameEn: 'Cash over and short',
    type: 'expense',
    parentCode: '52',
    role: 'cash_variance',
  },
];

/** The spending categories a shop sees on a payment voucher on day one. */
export interface DefaultExpenseCategory {
  name: string;
  nameEn: string;
  /** The account the category posts to. An advance is an asset, not an expense. */
  accountCode: string;
}

export const DEFAULT_EXPENSE_CATEGORIES: readonly DefaultExpenseCategory[] = [
  { name: 'مستلزمات', nameEn: 'Supplies', accountCode: '521' },
  { name: 'رواتب وأجور', nameEn: 'Salaries', accountCode: '522' },
  { name: 'إيجار', nameEn: 'Rent', accountCode: '523' },
  { name: 'كهرباء ومياه', nameEn: 'Utilities', accountCode: '524' },
  { name: 'صيانة', nameEn: 'Maintenance', accountCode: '525' },
  { name: 'نقل ومواصلات', nameEn: 'Transport', accountCode: '526' },
  { name: 'مصروفات أخرى', nameEn: 'Other', accountCode: '527' },
  { name: 'سلف', nameEn: 'Employee advances', accountCode: '114' },
];

/** The code for the nth branch's drawer, e.g. 1111.1, 1111.2. */
export function branchCashCode(index: number): string {
  return `${CASH_PARENT_CODE}.${index}`;
}
