import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { LocaleProvider, PlatformProvider } from '@packages/ui-components';
import { salesReducer, catalogReducer, systemReducer } from '@packages/ui-components/store';
import { PosScreen } from '@packages/ui-components/screens/pos/PosScreen';

const store = configureStore({
  reducer: {
    sales: salesReducer,
    catalog: catalogReducer,
    system: systemReducer,
    auth: (state: any = { user: { id: 'user-1', companyId: 'c1', name: 'آية محمود', branchRoles: [] }, branchRoles: [], status: 'idle' }) => state,
  },
  preloadedState: {
    sales: { currentShift: { id: 'shift-1', status: 'open' }, status: 'idle', error: null } as any,
    system: { subscription: null, registeredDevice: null } as any,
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
        <PosScreen />
      </PlatformProvider>
    </LocaleProvider>
  </Provider>,
);
