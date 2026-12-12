/**
 * The shell chrome speaks the shop's language.
 *
 * A page can be fully translated and still read half in English, because the
 * navigation, the header and the tab bar belong to the shell and not to a
 * screen. This guard fails when a label a person reads is a literal instead of
 * a dictionary key, so the half-language screen cannot come back.
 *
 * It looks only at what is rendered as text or as a visible label, not at
 * class names, test ids or code.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');
const APPS_DIR = path.join(REPO_ROOT, 'apps');

/** The files that draw chrome rather than a screen. */
const CHROME_FILES = ['app/App.tsx', 'app/page.tsx', 'app/layout.tsx', 'main.tsx', 'app/providers.tsx'];

/** Text that is deliberately not translated, with the reason it is allowed. */
const ALLOWED: Array<{ pattern: RegExp; why: string }> = [
  { pattern: /^Smart Retail OS$/, why: 'the product name, the same in both languages' },
  { pattern: /^[A-Z]{2,6}$/, why: 'an acronym the shop says as-is (POS, MFA, OCR)' },
  { pattern: /^[\d\s.,:%/()-]+$/, why: 'punctuation and figures' },
];

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function offenders(file: string): string[] {
  const source = stripComments(fs.readFileSync(file, 'utf8'));
  const found: string[] = [];
  const rel = path.relative(REPO_ROOT, file);

  const checks: Array<{ re: RegExp; describe: (m: RegExpExecArray) => string }> = [
    {
      // A text node between two tags: <strong>Catalog</strong>
      re: />\s*([A-Za-z][A-Za-z0-9 .&/'-]{1,40})\s*</g,
      describe: (m) => `rendered text "${m[1].trim()}"`,
    },
    {
      // A label the person reads, passed as a literal
      re: /\b(label|title|placeholder|subtitle|heading)\s*[:=]\s*'([A-Za-z][^']{1,60})'/g,
      describe: (m) => `${m[1]} "${m[2]}"`,
    },
  ];

  for (const check of checks) {
    for (const match of source.matchAll(check.re)) {
      const text = (match[2] ?? match[1]).trim();
      if (ALLOWED.some((allow) => allow.pattern.test(text))) continue;
      const line = source.slice(0, match.index).split('\n').length;
      found.push(`${rel}:${line} ${check.describe(match as RegExpExecArray)}`);
    }
  }

  return found;
}

describe('shell chrome is translated', () => {
  it('has no literal label in the shell files it checks', () => {
    // A shell is an app that renders the shared package; the backend serves
    // JSON and has no chrome a person reads.
    const shells = fs
      .readdirSync(APPS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((app) => {
        const manifest = path.join(APPS_DIR, app, 'package.json');
        if (!fs.existsSync(manifest)) return false;
        const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8')) as {
          dependencies?: Record<string, string>;
        };
        return Boolean(pkg.dependencies?.['@packages/ui-components']);
      });

    const found: string[] = [];
    for (const shell of shells) {
      for (const file of CHROME_FILES) {
        const full = path.join(APPS_DIR, shell, 'src', file);
        if (fs.existsSync(full)) found.push(...offenders(full));
      }
    }

    expect(found, `these labels are literals, not dictionary keys:\n${found.join('\n')}`).toEqual([]);
  });
});
