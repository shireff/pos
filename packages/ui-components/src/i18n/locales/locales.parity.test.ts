/**
 * Phase 20 — Localization QA, mechanical half.
 *
 * Mechanical checks only (no tone or MSA-quality judgement):
 *   1. the Arabic and English dictionaries define the same keys — a key that
 *      exists in only one locale silently falls back to Arabic for English
 *      users (`translate()` falls back to `dictionaries.ar`);
 *   2. no English value contains Arabic text (Arabic leaking into English mode);
 *   3. every key referenced by `t('...')` in the apps exists in the dictionaries
 *      — a missing key renders the raw dotted key to the user;
 *   4. no key is defined twice (the later definition silently wins);
 *   5. `{placeholder}` sets match between the two locales for each key.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../../..');
const LOCALE_FILE = path.join(HERE, 'ar.ts');
const ARABIC = /[\u0600-\u06FF]/;
const PLACEHOLDER = /\{(\w+)\}/g;

const source = fs.readFileSync(LOCALE_FILE, 'utf8');

/**
 * Extracts one `export const <name>: Dict = { ... }` block from the locale file.
 *
 * It tracks quotes but not comments, so an apostrophe in a comment inside a
 * dictionary (for example "the shop's sheet") starts a string that never ends and
 * this reports "unbalanced dictionary". Write comments in that file without
 * apostrophes, or teach this scanner about `//` first.
 */
function dictEntries(name: string): [string, string][] {
  const marker = new RegExp(`const ${name}\\s*:\\s*Dict\\s*=\\s*\\{`).exec(source);
  if (!marker) throw new Error(`no ${name} dictionary in ${LOCALE_FILE}`);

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
  if (end < 0) throw new Error(`unbalanced ${name} dictionary in ${LOCALE_FILE}`);

  const block = source.slice(index + 1, end);
  const entries: [string, string][] = [];
  const entry = /'([^']+)'\s*:\s*'((?:[^'\\]|\\.)*)'/g;
  let match: RegExpExecArray | null;
  while ((match = entry.exec(block))) entries.push([match[1], match[2]]);
  return entries;
}

const arEntries = dictEntries('ar');
const enEntries = dictEntries('en');
const ar = new Map(arEntries);
const en = new Map(enEntries);

function duplicateKeys(entries: [string, string][]): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const [key] of entries) {
    if (seen.has(key)) duplicates.push(key);
    seen.add(key);
  }
  return duplicates;
}

function placeholders(value: string): string {
  return [...value.matchAll(PLACEHOLDER)]
    .map((m) => m[1])
    .sort()
    .join(',');
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name))
      out.push(full);
  }
  return out;
}

/** Keys passed to `t('...')` anywhere in the UI code. */
function referencedKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  const files = [
    ...sourceFiles(path.join(REPO_ROOT, 'apps/desktop/src')),
    ...sourceFiles(path.join(REPO_ROOT, 'apps/android/src')),
    ...sourceFiles(path.join(REPO_ROOT, 'packages/ui-components/src')),
  ];
  const call = /\bt\(\s*'([a-zA-Z0-9_.]+)'\s*[,)]/g;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(call)) {
      if (!keys.has(match[1])) keys.set(match[1], path.relative(REPO_ROOT, file));
    }
  }
  return keys;
}

describe('locale dictionaries', () => {
  it('parsed both dictionaries', () => {
    expect(arEntries.length).toBeGreaterThan(500);
    expect(enEntries.length).toBeGreaterThan(300);
  });

  it('define the same translation keys in Arabic and English', () => {
    const onlyInAr = [...ar.keys()].filter((key) => !en.has(key));
    const onlyInEn = [...en.keys()].filter((key) => !ar.has(key));

    expect(
      { onlyInAr: onlyInAr.length, onlyInEn: onlyInEn.length, sample: onlyInAr.slice(0, 10) },
      'a key missing from one locale falls back to Arabic for English users',
    ).toEqual({ onlyInAr: 0, onlyInEn: 0, sample: [] });
  });

  it('have no Arabic text in English values', () => {
    const leaking = [...en].filter(([, value]) => ARABIC.test(value)).map(([key]) => key);

    expect(
      { count: leaking.length, sample: leaking.slice(0, 10) },
      'English mode must not render Arabic copy',
    ).toEqual({ count: 0, sample: [] });
  });

  it('define every key the UI references', () => {
    const referenced = referencedKeys();
    const missingAr = [...referenced.keys()].filter((key) => !ar.has(key));
    const missingEn = [...referenced.keys()].filter((key) => !en.has(key));

    expect(
      {
        referenced: referenced.size,
        missingAr: missingAr.length,
        missingEn: missingEn.length,
        sample: missingAr.slice(0, 10),
      },
      'a missing key renders the raw dotted key to the user',
    ).toEqual({ referenced: referenced.size, missingAr: 0, missingEn: 0, sample: [] });
  });

  it('define no key twice', () => {
    expect({ ar: duplicateKeys(arEntries), en: duplicateKeys(enEntries) }).toEqual({
      ar: [],
      en: [],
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

  it('have no empty values', () => {
    const empty = [...ar, ...en]
      .filter(([, value]) => value.trim().length === 0)
      .map(([key]) => key);

    expect(empty).toEqual([]);
  });
});
