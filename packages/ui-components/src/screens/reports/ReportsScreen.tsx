import { useEffect, useMemo, useState } from 'react';
import { useSharedDispatch, useSharedSelector } from '../../store/hooks';
import {
  fetchBranchComparison,
  fetchCashFlow,
  fetchCustomerLoyalty,
  fetchDailySales,
  fetchEmployeePerformance,
  fetchInventoryValuation,
  fetchProfitLoss,
  fetchShiftSummary,
  fetchStockMovements,
  fetchStoreHealth,
  fetchSupplierPerformance,
  fetchTaxReport,
} from '../../store/reportsSlice';
import { canPrint, useSessionPermissions } from '../../permissions/session-permissions';
import { usePlatform } from '../../platform';
import { useTenantDisplayName } from '../../tenant';
import { useLocale, useT } from '../../i18n';
import { reportCsv, reportFileName, reportTable } from './report-view';
import { buildReportDocument, resolvePrintSettings, type PrintLocale } from '@packages/domain-printing';

/**
 * The reports, in the one place both shells render them.
 *
 * Two rules the screen keeps, because reports are the figures a shop is judged on:
 *
 *  1. A tab is offered only to somebody whose token carries that report's code.
 *     The routes are guarded per report (reports.view.sales for the daily figures,
 *     reports.view.financial for profit and loss), so "may see reports" is not one
 *     permission, and a screen that showed every tab to everyone offered eleven
 *     refusals.
 *  2. What is on screen is what is printed and what is exported. The table, the
 *     PDF and the CSV are built from the same payload in the same pass, so the
 *     paper cannot disagree with the screen.
 */

type ReportTab =
  | 'daily-sales'
  | 'shift-summary'
  | 'pnl'
  | 'inventory-valuation'
  | 'stock-movements'
  | 'branch-comparison'
  | 'employee-performance'
  | 'customer-loyalty'
  | 'tax'
  | 'supplier-performance'
  | 'store-health'
  | 'cash-flow';

/** The code each report's route requires, in the order the screen lists them. */
export const REPORT_TABS: ReadonlyArray<{ key: ReportTab; labelKey: string; code: string }> = [
  { key: 'daily-sales', labelKey: 'reports.dailySales', code: 'reports.view.sales' },
  { key: 'shift-summary', labelKey: 'reports.shiftSummary', code: 'reports.view.sales' },
  { key: 'pnl', labelKey: 'reports.profitLoss', code: 'reports.view.financial' },
  { key: 'inventory-valuation', labelKey: 'reports.inventoryValuation', code: 'reports.view.inventory' },
  { key: 'stock-movements', labelKey: 'reports.stockMovements', code: 'reports.view.inventory' },
  { key: 'branch-comparison', labelKey: 'reports.branchComparison', code: 'reports.branch_comparison.view' },
  { key: 'employee-performance', labelKey: 'reports.employeePerformance', code: 'reports.view.employees' },
  { key: 'customer-loyalty', labelKey: 'reports.customerLoyalty', code: 'reports.view.customers' },
  { key: 'tax', labelKey: 'reports.tax', code: 'reports.view.financial' },
  { key: 'supplier-performance', labelKey: 'reports.supplierPerformance', code: 'reports.view.purchasing' },
  { key: 'store-health', labelKey: 'reports.storeHealth', code: 'reports.view' },
  { key: 'cash-flow', labelKey: 'reports.cashFlow', code: 'reports.view.financial' },
];

export function ReportsScreen({ isOffline = false }: { isOffline?: boolean }): React.ReactElement {
  const t = useT();
  const { locale } = useLocale();
  const tenantName = useTenantDisplayName();
  const dispatch = useSharedDispatch();
  const platform = usePlatform();
  const permissions = useSessionPermissions();

  const reports = useSharedSelector((state) => state.reports);
  const companyId = useSharedSelector((state) => state.auth?.user?.companyId ?? null);

  const available = useMemo(
    () => REPORT_TABS.filter((tab) => permissions.can(tab.code)),
    [permissions.status, permissions.codes],
  );
  const [tab, setTab] = useState<ReportTab>(available[0]?.key ?? 'daily-sales');

  // A person who may not open the tab they were on (a session change) falls back
  // to the first one they may open rather than staring at a refusal.
  useEffect(() => {
    if (available.length > 0 && !available.some((entry) => entry.key === tab)) {
      setTab(available[0].key);
    }
  }, [available, tab]);

  useEffect(() => {
    if (!permissions.can(REPORT_TABS.find((entry) => entry.key === tab)?.code ?? '')) return;
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 7)}-01`;
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    switch (tab) {
      case 'daily-sales':
        void dispatch(fetchDailySales({ branchId: '', date: today }));
        break;
      case 'shift-summary':
        void dispatch(fetchShiftSummary({ ref: 'current' }));
        break;
      case 'pnl':
        void dispatch(fetchProfitLoss({ from: monthStart, to: today }));
        break;
      case 'inventory-valuation':
        void dispatch(fetchInventoryValuation({ date: today }));
        break;
      case 'stock-movements':
        void dispatch(fetchStockMovements({ warehouseId: '', from: thirtyDaysAgo, to: today }));
        break;
      case 'branch-comparison':
        void dispatch(fetchBranchComparison({ from: thirtyDaysAgo, to: today }));
        break;
      case 'employee-performance':
        void dispatch(fetchEmployeePerformance({ branchId: '', from: thirtyDaysAgo, to: today }));
        break;
      case 'customer-loyalty':
        void dispatch(fetchCustomerLoyalty({ from: thirtyDaysAgo, to: today }));
        break;
      case 'tax':
        void dispatch(fetchTaxReport({ year: new Date().getFullYear(), month: new Date().getMonth() + 1 }));
        break;
      case 'supplier-performance':
        void dispatch(fetchSupplierPerformance({ from: thirtyDaysAgo, to: today }));
        break;
      case 'store-health':
        void dispatch(fetchStoreHealth({ companyId: companyId ?? '' }));
        break;
      case 'cash-flow':
        void dispatch(fetchCashFlow({ from: thirtyDaysAgo, to: today }));
        break;
    }
  }, [dispatch, tab, companyId, permissions.status, permissions.codes]);

  const payload = useMemo(() => {
    switch (tab) {
      case 'daily-sales': return reports.dailySales;
      case 'shift-summary': return reports.shiftSummary;
      case 'pnl': return reports.profitLoss;
      case 'inventory-valuation': return reports.inventoryValuation;
      case 'stock-movements': return reports.stockMovements;
      case 'branch-comparison': return reports.branchComparison;
      case 'employee-performance': return reports.employeePerformance;
      case 'customer-loyalty': return reports.customerLoyalty;
      case 'tax': return reports.tax;
      case 'supplier-performance': return reports.supplierPerformance;
      case 'store-health': return reports.storeHealth;
      case 'cash-flow': return reports.cashFlow;
      default: return null;
    }
  }, [tab, reports]);

  const table = useMemo(() => reportTable(payload), [payload]);

  const download = (content: string, fileName: string, type: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  /** The same table, printed: one document, built from the figures on screen. */
  const mayPrint = canPrint(permissions, 'report', platform.company?.printingEnabled);

  const print = async () => {
    if (!mayPrint) return;
    const document = buildReportDocument(
      {
        reportId: `${tab}-${companyId ?? 'company'}`,
        title: `${tenantName} — ${t(`reports.${tab.replace(/-/g, '_')}`)}`,
        period: new Date().toISOString().slice(0, 10),
        columns: table.columns.map((column) => ({ key: column.key, label: column.label, weight: 1 })),
        rows: table.rows.map((row) => ({
          cells: Object.fromEntries(table.columns.map((column) => [column.key, row[column.key] ?? ''])),
        })),
        generatedAt: new Date().toISOString(),
      },
      {
        company: { companyName: tenantName, branchName: companyId ?? '' },
        locale: locale as PrintLocale,
        numerals: locale === 'ar' ? 'arabic-indic' : 'latin',
        currencyCode: platform.company?.currencyCode ?? '',
        timeZone: platform.company?.timezone ?? 'Africa/Cairo',
      },
    );
    await platform.print.print(document, resolvePrintSettings('report'), { preference: 'pdf' });
  };

  return (
    <div className="page">
      {isOffline && <div className="offline-banner">{t('reports.offlineLimited')}</div>}

      <div className="page-header">
        <div>
          <h1 className="page-title">
            {tenantName} — {t('reports.title')}
          </h1>
          <p className="page-subtitle">{t('reports.viewAndExportBusinessReports')}</p>
        </div>
        <div className="row" style={{ gap: 'var(--space-2)', flexWrap: 'wrap' }}>
          {mayPrint && (
            <button type="button" className="btn btn-secondary" onClick={() => void print()} disabled={table.empty}>
              {t('reports.exportPdf')}
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={table.empty}
            onClick={() => download(reportCsv(table), reportFileName(tab, 'csv'), 'text/csv;charset=utf-8')}
          >
            {t('reports.exportCsv')}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={table.empty}
            onClick={() =>
              download(JSON.stringify(payload, null, 2), reportFileName(tab, 'json'), 'application/json')
            }
          >
            {t('reports.exportJson')}
          </button>
        </div>
      </div>

      {available.length === 0 && <div className="error-banner">{t('reports.noPermission')}</div>}

      <div className="row" style={{ gap: 'var(--space-2)', flexWrap: 'wrap', marginBlockEnd: 'var(--space-4)' }}>
        {available.map((entry) => (
          <button
            key={entry.key}
            type="button"
            className={`btn btn-sm${tab === entry.key ? ' btn-primary' : ' btn-secondary'}`}
            onClick={() => setTab(entry.key)}
          >
            {t(entry.labelKey)}
          </button>
        ))}
      </div>

      {reports.status === 'loading' && <p className="page-subtitle">{t('common.loading')}</p>}
      {reports.error && <div className="error-banner">{reports.error}</div>}

      {table.empty && reports.status !== 'loading' ? (
        <div className="empty-state">
          <p className="empty-state-title">{t('reports.nothing')}</p>
        </div>
      ) : (
        <div className="card">
          <div className="card-body" style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {table.columns.map((column) => (
                    <th key={column.key} style={{ textAlign: 'start', padding: 'var(--space-2)' }}>
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, index) => (
                  <tr key={index}>
                    {table.columns.map((column) => (
                      <td key={column.key} className="num" style={{ padding: 'var(--space-2)' }}>
                        {row[column.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
