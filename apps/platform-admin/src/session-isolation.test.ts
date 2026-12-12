/**
 * The master panel is its own surface with its own session.
 *
 * Three properties, each of which has been wrong in this repository before:
 *   1. the admin session is stored under its own key, not the tenant one;
 *   2. nothing in the panel imports tenant application code;
 *   3. the panel does not reuse the tenant apps' auth storage.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const APP_ROOT = resolve(__dirname, '..');
const REPO = resolve(APP_ROOT, '../..');
const TENANT_STORAGE_KEY = 'smart_retail_os_auth_session';

function sources(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sources(full, files);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) files.push(full);
  }
  return files;
}

describe('master panel session isolation', () => {
  it('stores the admin session under its own key', () => {
    const session = readFileSync(join(APP_ROOT, 'src/session.ts'), 'utf8');
    expect(session).toContain("'platform-admin.session'");
    expect(session).not.toContain(TENANT_STORAGE_KEY);
  });

  it('never touches the tenant session key', () => {
    for (const file of sources(join(APP_ROOT, 'src'))) {
      expect(readFileSync(file, 'utf8'), file).not.toContain(TENANT_STORAGE_KEY);
    }
  });

  it('imports no tenant application code', () => {
    // The shared design system is not tenant application code: the panel may
    // use its components (the invoice layout editor does), but it must never
    // import a tenant app or its feature modules.
    const forbidden = ['@apps/desktop', '@apps/android'];
    const offenders: string[] = [];

    for (const file of sources(join(APP_ROOT, 'src'))) {
      const source = readFileSync(file, 'utf8');
      for (const specifier of forbidden) {
        if (source.includes(`from '${specifier}`) || source.includes(`from "${specifier}`)) {
          offenders.push(`${file.replace(REPO + '/', '')} imports ${specifier}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
