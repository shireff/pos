'use client';

import { type ReactNode, useEffect } from 'react';
import { Provider } from 'react-redux';
import { store } from '../lib/store';
import { fetchMe } from '../lib/store/authSlice';
import { hardware } from '../lib/hardware';
import { printService, settingsFor } from '../lib/printing';
import {
  COMPANY_PROFILE_COMMAND,
  LocaleProvider,
  LocalDataUnavailableBanner,
  PlatformProvider,
  useCompanyProfile,
} from '@packages/ui-components';
import { useSelector } from 'react-redux';
import { setLocale } from '@packages/shared-kernel';
import { readLocalCompanyRow, rememberCompanyRow } from '../lib/company-profile';

/**
 * The shell's way of reading its own copy of the company row.
 *
 * The shared loader asks this before the API, so a phone with no network still
 * opens on the shop's language and money instead of on a gap. It answers only for
 * the one command the shared contract names, so a future command is not silently
 * served this row.
 */
async function readLocalCompany(command: string): Promise<unknown> {
  if (command !== COMPANY_PROFILE_COMMAND) throw new Error(`unknown local command: ${command}`);
  return readLocalCompanyRow();
}

function AndroidShell({ children }: { children: ReactNode }) {
  const token = useSelector((state: { auth?: { token?: string | null } }) => state.auth?.token ?? null);
  const { profile: company, localStatus } = useCompanyProfile(Boolean(token), 60_000, readLocalCompany);

  // Every profile that arrives is written down, whether it came from the API or
  // from the cache, so the next boot with no network is already correct.
  useEffect(() => {
    if (!company) return;
    void rememberCompanyRow(company).catch(() => {
      // A device that will not store it still works; the next boot just has to
      // ask the network again.
    });
  }, [company]);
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
      <LocalDataUnavailableBanner localStatus={localStatus} />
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
