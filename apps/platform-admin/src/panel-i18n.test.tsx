/**
 * The panel, in both languages, as a person sees it.
 *
 * The dictionary test proves the keys exist. This one renders the screens and
 * reads the words back: the panel is where a key becomes something a person
 * reads, and a screen that reaches for a literal instead of the dictionary is
 * invisible to a key check. The two screens here are the ones every operator
 * meets first, the sign-in form and the client list.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LocaleProvider } from '@packages/ui-components';
import { ClientList, SignIn } from './App';

const ARABIC = /[\u0600-\u06FF]/;
/** A word in Latin letters: two or more, so a code like `123456` does not count. */
const LATIN_WORD = /[A-Za-z]{2,}/;

/** The words a person reads, with the markup and the attributes taken away. */
function visibleText(element: JSX.Element): string {
  const html = renderToStaticMarkup(element);
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function render(locale: 'ar' | 'en', screen: JSX.Element): string {
  return visibleText(<LocaleProvider locale={locale}>{screen}</LocaleProvider>);
}

describe('the panel speaks the language it is set to', () => {
  it('renders the sign-in screen in Arabic, with no English words left in it', () => {
    const text = render('ar', <SignIn onSignedIn={() => undefined} />);
    expect(text).toContain('لوحة التحكم');
    expect(text).toContain('البريد الإلكتروني');
    expect(text).toContain('كلمة المرور');
    expect(ARABIC.test(text)).toBe(true);
    expect(LATIN_WORD.test(text)).toBe(false);
  });

  it('renders the same screen in English, with no Arabic left in it', () => {
    const text = render('en', <SignIn onSignedIn={() => undefined} />);
    expect(text).toContain('Master panel');
    expect(text).toContain('Email');
    expect(text).toContain('Password');
    expect(ARABIC.test(text)).toBe(false);
  });

  it('renders the client list in Arabic, column heads and empty state included', () => {
    const text = render('ar', <ClientList onSelect={() => undefined} />);
    expect(text).toContain('العملاء');
    expect(text).toContain('لا يوجد عملاء بعد.');
    expect(text).toContain('الاستحقاق');
    expect(LATIN_WORD.test(text)).toBe(false);
  });

  it('renders the client list in English, with no Arabic left in it', () => {
    const text = render('en', <ClientList onSelect={() => undefined} />);
    expect(text).toContain('Clients');
    expect(text).toContain('No clients yet.');
    expect(text).toContain('Entitlement');
    expect(ARABIC.test(text)).toBe(false);
  });

  it.each(['ar', 'en'] as const)('leaves no dictionary key on screen in %s', (locale) => {
    // A key that is missing from the dictionary renders as its own dotted name.
    // This is the failure the operator would actually see, so it is asserted on
    // the rendered words rather than on the dictionaries.
    const signIn = render(locale, <SignIn onSignedIn={() => undefined} />);
    const clients = render(locale, <ClientList onSelect={() => undefined} />);
    expect(signIn).not.toMatch(/admin\./);
    expect(clients).not.toMatch(/admin\./);
  });
});
