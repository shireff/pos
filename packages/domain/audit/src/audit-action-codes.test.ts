/**
 * The audit action code table is the single source of truth (Security.md §5).
 *
 * Two drifts have already happened on this repo: a code with no route behind it,
 * and a category audited with no code to record it under. These assertions make
 * either one a failing test:
 *   - the catalog in docs/Event_Catalog.md §12 must match the table exactly;
 *   - every code a backend route writes must exist in the table;
 *   - no code may be declared twice or left half-described.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUDIT_ACTION_CODES, AUDIT_ACTION_CODE_SET, renderAuditActionCodeTable } from './audit-action-codes';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');
const CATALOG = path.join(REPO_ROOT, 'docs/Event_Catalog.md');
const START = '<!-- AUDIT-ACTION-CODES:START -->';
const END = '<!-- AUDIT-ACTION-CODES:END -->';

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('audit action code table', () => {
  it('declares every code once, fully described', () => {
    const codes = AUDIT_ACTION_CODES.map((definition) => definition.code);
    const duplicates = codes.filter((code, index) => codes.indexOf(code) !== index);

    expect(duplicates).toEqual([]);
    for (const definition of AUDIT_ACTION_CODES) {
      expect(definition.code).toMatch(/^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$/);
      expect(definition.category.length).toBeGreaterThan(0);
      expect(definition.event).toMatch(/^[A-Z][A-Za-z]+$/);
      expect(definition.description.length).toBeGreaterThan(10);
    }
  });

  it('matches the generated catalog block in docs/Event_Catalog.md', () => {
    const doc = fs.readFileSync(CATALOG, 'utf8');
    const start = doc.indexOf(START);
    const end = doc.indexOf(END);

    expect(start, 'the generated block is missing from Event_Catalog.md').toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);

    const onDisk = doc.slice(start + START.length, end).trim();
    // Regenerate rather than compare to a stored copy, so the assertion cannot
    // itself go stale. Run `node scripts/generate-audit-catalog.mjs` to fix it.
    expect(onDisk).toBe(renderAuditActionCodeTable());
  });

  it('documents every code the backend writes', () => {
    const unknown: string[] = [];
    const call = /actionCode:\s*'([^']+)'/g;

    for (const file of sourceFiles(path.join(REPO_ROOT, 'apps/backend/src'))) {
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(call)) {
        if (!AUDIT_ACTION_CODE_SET.has(match[1])) {
          unknown.push(`${match[1]} in ${path.relative(REPO_ROOT, file)}`);
        }
      }
    }

    expect(unknown).toEqual([]);
  });

  it('has a code for every category Security.md §5 lists', () => {
    const categories = new Set<string>(
      AUDIT_ACTION_CODES.map((definition) => String(definition.category)),
    );
    const required = [
      'Authentication',
      'Permissions and roles',
      'Catalog and pricing',
      'Inventory',
      'Sales',
      'CRM',
      'Promotions',
      'Devices',
      'Subscription and licence',
      'Backup',
      'Sync',
    ];

    expect(required.filter((category) => !categories.has(category))).toEqual([]);
  });
});
