'use client';

import { type ReactNode } from 'react';
import { Provider } from 'react-redux';
import { store } from '../lib/store';
import { fetchMe } from '../lib/store/authSlice';
import { hardware } from '../lib/hardware';
import { printService, settingsFor } from '../lib/printing';
import { LocaleProvider, PlatformProvider, ToastProvider } from '@packages/ui-components';
import { setLocale } from '@packages/shared-kernel';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <Provider store={store}>
      <LocaleProvider locale="ar" onChange={(locale) => setLocale(locale)}>
        <PlatformProvider
          value={{ runtime: hardware.runtime, hardware, print: { print: (doc, settings, options) => printService.print(doc, settings, options), settingsFor }, refreshSession: () => void store.dispatch(fetchMe()), currencyCode: 'EGP' }}
        >
          <ToastProvider>{children}</ToastProvider>
        </PlatformProvider>
      </LocaleProvider>
    </Provider>
  );
}
