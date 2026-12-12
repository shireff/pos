import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import './styles/base.css';
import '@packages/ui-components/src/styles/index.css';
import App from './app/App';
import { store } from './lib/store';
import { fetchMe } from './lib/store/authSlice';
import { hardware } from './lib/hardware';
import { printService, settingsFor } from './lib/printing';
import {
  LocaleProvider,
  LocalDataUnavailableBanner,
  PlatformProvider,
  ToastProvider,
  useCompanyProfile,
} from '@packages/ui-components';
import { useSelector } from 'react-redux';
import { setLocale } from '@packages/shared-kernel';
import { desktopStartupProblem } from './bootstrap/startup-gate';
import { tauriInvoke } from './bootstrap/tauri-bridge';
import { installSettingsChangeTrigger } from './lib/backup/rolling-backup-controller';

const container = document.getElementById('root');
if (!container) {
  throw new Error('[Desktop] Root element #root not found in index.html');
}

const root = ReactDOM.createRoot(container);

/**
 * The company profile decides money, language and timezone on every screen, so
 * it is read once a session exists and handed down through the platform context.
 * Until it arrives the screens show a gap rather than a guessed currency.
 */
function Shell() {
  const token = useSelector((state: { auth?: { token?: string | null } }) => state.auth?.token ?? null);
  // Local row first (the shop's own database), API second: a till with no
  // network still prints the right money.
  const { profile: company, localStatus } = useCompanyProfile(Boolean(token), 60_000, (command) => tauriInvoke(command));
  // The shop's language comes from its own record, and the document follows it,
  // so an English shop is laid out left to right rather than Arabic with
  // English words in it.
  const stored = (() => {
    try {
      return window.localStorage.getItem('pos.locale');
    } catch {
      return null;
    }
  })();
  const locale: 'ar' | 'en' = stored === 'ar' || stored === 'en' ? stored : (company?.locale ?? 'ar');
  React.useEffect(() => {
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
          print: {
            print: (doc, settings, options) => printService.print(doc, settings, options),
            settingsFor,
          },
          refreshSession: () => void store.dispatch(fetchMe()),
          company,
        }}
      >
        <LocalDataUnavailableBanner localStatus={localStatus} />
        <ToastProvider>
          <App />
        </ToastProvider>
      </PlatformProvider>
    </LocaleProvider>
  );
}

// Every successful settings write refreshes the shop's rolling backup.
installSettingsChangeTrigger();

// Refuse to start on an installation whose database is not where it should be,
// instead of coming up empty and looking like the shop lost its data.
void desktopStartupProblem().then((startupProblem) => {
  if (startupProblem) {
    root.render(
      <div
        dir="auto"
        style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', lineHeight: 1.6 }}
      >
        <h1 style={{ fontSize: '1.25rem' }}>Smart Retail OS</h1>
        <pre style={{ whiteSpace: 'pre-wrap' }}>{startupProblem}</pre>
      </div>,
    );
    return;
  }
  root.render(
    <React.StrictMode>
      <Provider store={store}>
        <Shell />
      </Provider>
    </React.StrictMode>,
  );
});
