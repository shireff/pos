'use client';

import { type ReactNode, useEffect } from 'react';
import { Provider } from 'react-redux';
import { store } from '../lib/store';
import { fetchMe } from '../lib/store/authSlice';
import { hardware } from '../lib/hardware';
import { printService, settingsFor } from '../lib/printing';
import { LocaleProvider, PlatformProvider, useCompanyProfile } from '@packages/ui-components';
import { useSelector } from 'react-redux';
import { setLocale } from '@packages/shared-kernel';

function AndroidShell({ children }: { children: ReactNode }) {
  const token = useSelector((state: { auth?: { token?: string | null } }) => state.auth?.token ?? null);
  const company = useCompanyProfile(Boolean(token));
  const stored = (() => {
    try {
      return window.localStorage.getItem('pos.locale');
    } catch {
      return null;
    }
  })();
  const locale: 'ar' | 'en' = stored === 'ar' || stored === 'en' ? stored : (company?.locale ?? 'ar');
  useEffect(() => {
    setLocale(locale);
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
  }, [locale]);

  return (
    <LocaleProvider locale={locale} onChange={(next) => setLocale(next)}>
    <PlatformProvider
      value={{
        runtime: hardware.runtime,
        hardware,
        print: { print: (doc, settings, options) => printService.print(doc, settings, options), settingsFor },
        refreshSession: () => void store.dispatch(fetchMe()),
        company,
      }}
    >
      {children}
    </PlatformProvider>
    </LocaleProvider>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <Provider store={store}>
      <AndroidShell>{children}</AndroidShell>
    </Provider>
  );
}
