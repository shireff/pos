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
import { LocaleProvider, PlatformProvider, ToastProvider } from '@packages/ui-components';
import { setLocale } from '@packages/shared-kernel';
import { desktopStartupProblem } from './bootstrap/startup-gate';
import { installSettingsChangeTrigger } from './lib/backup/rolling-backup-controller';

const container = document.getElementById('root');
if (!container) {
  throw new Error('[Desktop] Root element #root not found in index.html');
}

const root = ReactDOM.createRoot(container);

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
        <LocaleProvider locale="ar" onChange={(locale) => setLocale(locale)}>
          <PlatformProvider
            value={{ runtime: hardware.runtime, hardware, print: { print: (doc, settings, options) => printService.print(doc, settings, options), settingsFor }, refreshSession: () => void store.dispatch(fetchMe()), currencyCode: 'EGP' }}
          >
            <ToastProvider>
              <App />
            </ToastProvider>
          </PlatformProvider>
        </LocaleProvider>
      </Provider>
    </React.StrictMode>,
  );
});
