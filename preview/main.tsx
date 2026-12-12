import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { LocaleProvider, PlatformProvider } from '@packages/ui-components';
import { salesReducer, catalogReducer, systemReducer } from '@packages/ui-components/store';
import purchasingReducer from '../apps/desktop/src/lib/store/purchasingSlice';
import { PosScreen } from '@packages/ui-components/screens/pos/PosScreen';
import { AccountingPage } from '@packages/ui-components/screens/accounting/AccountingPage';
import { PurchasingPage } from '../apps/desktop/src/features/purchasing/PurchasingPage';
import DesktopApp from '../apps/desktop/src/app/App';
import inventoryReducer from '../apps/android/src/lib/store/inventorySlice';
import { StockTransferWizard } from '../apps/android/src/features/inventory/StockTransferWizard';
import { StockAdjustmentSheet } from '../apps/android/src/features/inventory/StockAdjustmentSheet';

const store = configureStore({
  reducer: {
    sales: salesReducer,
    catalog: catalogReducer,
    system: systemReducer,
    purchasing: purchasingReducer,
    inventory: inventoryReducer,
    auth: (state: any = { user: { id: 'user-1', companyId: 'c1', name: 'Aya Mahmoud', branchRoles: ['reports.all_branches'] }, token: 'preview-token', branchRoles: ['reports.all_branches'], status: 'idle' }) => state,
  },
  preloadedState: {
    sales: { currentShift: { id: 'shift-1', status: 'open' }, status: 'idle', error: null } as any,
    system: { subscription: null, registeredDevice: null } as any,
    purchasing: {
      purchaseOrders: [        { id: 'po-1', poNumber: 'PO-2026-0007', supplierId: 's1', supplierName: 'مكتبة النور', status: 'approved', totalAmountPiasters: 125000, currencyCode: 'EGP', orderDate: '2026-12-10', expectedDate: '2026-12-14', lines: [] },
        { id: 'po-2', poNumber: 'PO-2026-0008', supplierId: 's2', supplierName: 'شركة الدلتا', status: 'draft', totalAmountPiasters: 45500, currencyCode: 'EGP', orderDate: '2026-12-11', expectedDate: '2026-12-18', lines: [] },
      ],
      filter: 'all',
      status: 'idle',
      currentPurchaseOrder: null,
    } as any,
    inventory: {
      movements: [],
      warehouses: [
        { id: 'wh-main', name: 'Main store' },
        { id: 'wh-branch', name: 'Branch store' },
      ],
      status: 'idle',
      error: null,
    } as any,
  } as any,
});

const hardware: any = {
  runtime: 'desktop',
  capabilities: { printer: true, cashDrawer: true, scale: true, scanners: ['hid-wedge'] },
  getReceiptPrinter: () => ({}),
  getCashDrawer: () => ({ open: async () => {} }),
  getScale: () => ({}),
  createBarcodeScanner: () => ({ startScan: async () => {}, stopScan: () => {}, onScanResult: () => {} }),
};
const print: any = { print: async () => ({ delivered: 'pdf' }), settingsFor: () => ({}) };

// ?currency=SAR&locale=en makes the preview show a different market without a rebuild.
const params = new URLSearchParams(window.location.search);
const currencyCode = params.get('currency') ?? 'EGP';
const locale = (params.get('locale') === 'en' ? 'en' : 'ar') as 'ar' | 'en';
document.documentElement.lang = locale;
document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';

const screen = params.get('screen') ?? 'pos';
function Screen() {
  if (screen === 'app') return <DesktopApp />;
  if (screen === 'accounting') return <AccountingPage />;
  if (screen === 'purchasing') return <PurchasingPage />;
  if (screen === 'transfer') return <StockTransferWizard onClose={() => {}} />;
  if (screen === 'adjust') return <StockAdjustmentSheet onClose={() => {}} productId="product-1" />;
  return <PosScreen />;
}

createRoot(document.getElementById('root')!).render(
  <Provider store={store}>
    <LocaleProvider locale={locale} onChange={() => {}}>
      <PlatformProvider value={{
          runtime: 'desktop',
          hardware,
          print,
          refreshSession: () => {},
          company: { companyId: 'c1', currencyCode, locale, timezone: 'Africa/Cairo' },
        }}>
        <Screen />
      </PlatformProvider>
    </LocaleProvider>
  </Provider>,
);
