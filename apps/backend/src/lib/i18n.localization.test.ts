/**
 * Phase 20 — Localization QA, mechanical half (backend dictionaries).
 *
 * Mechanical checks only (no tone or MSA-quality judgement):
 *   1. the Arabic and English dictionaries define the same keys;
 *   2. no English value contains Arabic text;
 *   3. no Arabic value is an untranslated machine code (an English identifier
 *      shown to an Arabic user);
 *   4. every key referenced from backend code (`t('...')`, `messageKey = '...'`)
 *      exists in both dictionaries;
 *   5. `{placeholder}` sets match between the locales for each key.
 *
 * Plus behaviour checks on locale resolution: Arabic is the default, and the
 * Accept-Language header is honoured.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAcceptLanguage, t } from './i18n';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const I18N_FILE = path.join(HERE, 'i18n.ts');
const ARABIC = /[\u0600-\u06FF]/;
const MACHINE_CODE = /^[A-Z][A-Z0-9_]{3,}$/;
const PLACEHOLDER = /\{(\w+)\}/g;

const source = fs.readFileSync(I18N_FILE, 'utf8');

/** Extracts one `const <name>: Dict = { ... }` block from the i18n module. */
function dictEntries(name: string): [string, string][] {
  const marker = new RegExp(`const ${name}\\s*:\\s*Dict\\s*=\\s*\\{`).exec(source);
  if (!marker) throw new Error(`no ${name} dictionary in ${I18N_FILE}`);

  const index = source.indexOf('{', marker.index + marker[0].length - 1);
  let depth = 0;
  let quote: string | null = null;
  let end = -1;
  for (let i = index; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === '\\') i += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') quote = char;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) throw new Error(`unbalanced ${name} dictionary in ${I18N_FILE}`);

  const entries: [string, string][] = [];
  const entry = /'([^']+)'\s*:\s*'((?:[^'\\]|\\.)*)'/g;
  let match: RegExpExecArray | null;
  const block = source.slice(index + 1, end);
  while ((match = entry.exec(block))) entries.push([match[1], match[2]]);
  return entries;
}

const ar = new Map(dictEntries('ar'));
const en = new Map(dictEntries('en'));

function placeholders(value: string): string {
  return [...value.matchAll(PLACEHOLDER)]
    .map((m) => m[1])
    .sort()
    .join(',');
}

/** Keys the backend hands to `t()` or to a DomainError's messageKey. */
function referencedKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  const patterns = [/\bt\(\s*'([a-zA-Z0-9_.]+)'\s*[,)]/g, /messageKey\s*=\s*'([a-zA-Z0-9_.]+)'/g];

  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      for (const pattern of patterns) {
        for (const match of text.matchAll(pattern)) {
          if (!keys.has(match[1])) keys.set(match[1], path.relative(HERE, full));
        }
      }
    }
  }

  walk(path.join(HERE, '..'));
  return keys;
}

describe('backend dictionaries', () => {
  it('parsed both dictionaries', () => {
    expect(ar.size).toBeGreaterThan(50);
    expect(en.size).toBeGreaterThan(50);
  });

  it('define the same translation keys in Arabic and English', () => {
    const onlyInAr = [...ar.keys()].filter((key) => !en.has(key));
    const onlyInEn = [...en.keys()].filter((key) => !ar.has(key));

    expect({ onlyInAr, onlyInEn }).toEqual({ onlyInAr: [], onlyInEn: [] });
  });

  it('have no Arabic text in English values', () => {
    expect([...en].filter(([, value]) => ARABIC.test(value)).map(([key]) => key)).toEqual([]);
  });

  it('have no Arabic value that is an untranslated machine code', () => {
    const codes = [...ar].filter(([, value]) => MACHINE_CODE.test(value)).map(([key]) => key);

    expect(codes, 'an Arabic user would be shown a raw English identifier').toEqual([]);
  });

  it('never map a key to its own name', () => {
    expect([...ar, ...en].filter(([key, value]) => key === value).map(([key]) => key)).toEqual([]);
  });

  it('define every key the backend references', () => {
    const referenced = referencedKeys();
    const missing = [...referenced.keys()].filter((key) => !ar.has(key) || !en.has(key));

    expect({ referenced: referenced.size, missing }).toEqual({
      referenced: referenced.size,
      missing: [],
    });
  });

  it('use the same placeholders in both locales', () => {
    const mismatched = [...ar]
      .filter(
        ([key, value]) => en.has(key) && placeholders(value) !== placeholders(en.get(key) ?? ''),
      )
      .map(([key]) => key);

    expect(mismatched).toEqual([]);
  });
});

describe('locale resolution', () => {
  it('defaults to Arabic when no Accept-Language header is present', () => {
    expect(parseAcceptLanguage(null)).toBe('ar');
    expect(parseAcceptLanguage(undefined)).toBe('ar');
  });

  it('honours the Accept-Language header', () => {
    expect(parseAcceptLanguage('en-US,en;q=0.9')).toBe('en');
    expect(parseAcceptLanguage('ar-EG;q=0.8,en;q=0.9')).toBe('en');
    expect(parseAcceptLanguage('ar-EG,en;q=0.5')).toBe('ar');
  });

  it('falls back to Arabic for unsupported languages', () => {
    expect(parseAcceptLanguage('fr-FR,fr;q=0.9')).toBe('ar');
  });

  it('returns Arabic by default and English on request', () => {
    expect(t('common.required')).toBe('مطلوب');
    expect(t('common.required', undefined, 'en')).toBe('Required');
  });

  it('falls back to the raw key for an unknown key', () => {
    expect(t('does.not.exist')).toBe('does.not.exist');
  });
});
