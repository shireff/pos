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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { LocaleProvider, translate } from '@packages/ui-components';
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

/**
 * The screens that need a backend cannot be rendered here, so they get the
 * cheaper check instead: every dictionary key their source asks for exists in
 * both languages, and no JSX text node in the file is a sentence.
 *
 * This is honest about what it proves. It does not prove those screens look
 * right; it proves that nothing in them can reach a screen as a raw key or as
 * copy written straight into the markup, which are the two failures that do not
 * announce themselves.
 */
describe('the panel source, without a backend', () => {
  const files = ['App.tsx', 'print-layout.tsx'];
  const sources = files.map((name) => ({
    name,
    text: readFileSync(join(__dirname, name), 'utf-8'),
  }));

  /** A JSX text node: what sits between a tag and the next one, on one line. */
  function jsxTextNodes(source: string): string[] {
    const found: string[] = [];
    for (const line of source.split('\n')) {
      if (line.trim().startsWith('//') || line.trim().startsWith('*')) continue;
      for (const match of line.matchAll(/(?<=>)[ \t]*([^<>{}]{2,200}?)[ \t]*(?=<)/g)) {
        const value = match[1].trim();
        if (/[A-Za-z\u0600-\u06FF]/.test(value)) found.push(value);
      }
    }
    return found;
  }

  it.each(files)('%s asks only for keys both dictionaries define', (name) => {
    const source = sources.find((entry) => entry.name === name)?.text ?? '';
    const keys = [...source.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(translate('ar', key), `${name} → ${key} (ar)`).not.toBe(key);
      expect(translate('en', key), `${name} → ${key} (en)`).not.toBe(key);
    }
  });

  it('would notice a sentence if one came back', () => {
    // The guard below is only worth having if it fails on the thing it looks for,
    // so the scanner is run against a planted literal.
    expect(jsxTextNodes('<td>No clients yet.</td>')).toContain('No clients yet.');
  });

  it.each(files)('%s carries no sentence written into its markup', (name) => {
    const source = sources.find((entry) => entry.name === name)?.text ?? '';
    // `Promise` is a type parameter between two generic brackets, not copy: the
    // only Latin word the scan may find in a JSX position.
    const allowed = new Set(['Promise']);
    const copy = jsxTextNodes(source).filter((value) => !allowed.has(value));
    expect(copy).toEqual([]);
  });
});
