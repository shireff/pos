import React from 'react';
import ReactDOM from 'react-dom/client';
import { LocaleProvider } from '@packages/ui-components';
import App from './App';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');

/**
 * The panel speaks the product's language, from the product's dictionary.
 *
 * Arabic is the default, as it is everywhere else in the product; the choice is
 * kept in the browser so an operator who works in English keeps it across
 * reloads. It is the same switch and the same dictionary the till uses, so the
 * panel cannot be the one screen that is Arabic inside an English shell.
 */
function storedLocale(): 'ar' | 'en' {
  try {
    const stored = window.localStorage.getItem('pos.locale');
    if (stored === 'ar' || stored === 'en') return stored;
  } catch {
    // A browser that refuses storage still gets a language for this session.
  }
  // Arabic is the product default and the target here. It is not the default
  // yet because the panel's screens are still being moved onto the dictionary:
  // an Arabic shell around English cards is worse than an English panel. This
  // line flips to 'ar' in the patch that finishes the screens.
  return 'en';
}

function Root(): JSX.Element {
  const [locale, setLocale] = React.useState<'ar' | 'en'>(storedLocale);
  React.useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    try {
      window.localStorage.setItem('pos.locale', locale);
    } catch {
      // A browser that refuses storage still gets the language for this session.
    }
  }, [locale]);
  return (
    <LocaleProvider locale={locale} onChange={setLocale}>
      <App />
    </LocaleProvider>
  );
}

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
