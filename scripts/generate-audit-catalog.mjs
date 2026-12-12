#!/usr/bin/env node
/**
 * Writes the audit action code table into docs/Event_Catalog.md §12.
 *
 * The table is rendered by `renderAuditActionCodeTable()` in
 * packages/domain/audit/src/audit-action-codes.ts, and this script calls that
 * function rather than re-reading the source. That is deliberate: an earlier
 * version parsed the file with a regular expression that only accepted
 * single-quoted descriptions with no apostrophe, so any description like "the
 * shop's own record" was silently dropped from the documentation. A parser that
 * can disagree with the renderer will eventually disagree with it, so there is
 * no parser now.
 *
 * The module is TypeScript, so it is bundled with esbuild first, exactly as
 * scripts/desktop/generate-schema-manifest.mjs does for the migrations.
 *
 * Usage:
 *   node scripts/generate-audit-catalog.mjs           # rewrite the block
 *   node scripts/generate-audit-catalog.mjs --check   # fail if it is stale
 */
import fs from 'node:fs';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..');
const START = '<!-- AUDIT-ACTION-CODES:START -->';
const END = '<!-- AUDIT-ACTION-CODES:END -->';
const DOC = path.join(ROOT, 'docs/Event_Catalog.md');
const SOURCE = path.join(ROOT, 'packages/domain/audit/src/audit-action-codes.ts');
const checkOnly = process.argv.includes('--check');

const work = mkdtempSync(path.join(tmpdir(), 'sros-audit-catalog-'));
const outfile = path.join(work, 'audit-action-codes.mjs');

try {
  await build({
    entryPoints: [SOURCE],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent',
  });

  const { renderAuditActionCodeTable, AUDIT_ACTION_CODES } = await import(
    pathToFileURL(outfile).href
  );

  if (AUDIT_ACTION_CODES.length === 0) {
    throw new Error('The audit action code table is empty');
  }

  const block = [START, renderAuditActionCodeTable(), END].join('\n');
  const doc = fs.readFileSync(DOC, 'utf8');
  const start = doc.indexOf(START);
  const end = doc.indexOf(END);

  const next =
    start !== -1 && end !== -1
      ? doc.slice(0, start) + block + doc.slice(end + END.length)
      : `${doc.trimEnd()}

## 12. Audit Action Code Index

Generated from \`packages/domain/audit/src/audit-action-codes.ts\` by
\`scripts/generate-audit-catalog.mjs\`. Every entry written to \`audit_entries\`
carries one of these codes; a code with no entry here, or an entry with no code,
fails \`audit-action-codes.test.ts\`.

${block}
`;

  if (next === doc) {
    console.log(`docs/Event_Catalog.md §12 is up to date (${AUDIT_ACTION_CODES.length} codes)`);
    process.exit(0);
  }

  if (checkOnly) {
    console.error(
      'docs/Event_Catalog.md §12 is stale. Run: node scripts/generate-audit-catalog.mjs',
    );
    process.exit(1);
  }

  fs.writeFileSync(DOC, next);
  console.log(`Wrote ${AUDIT_ACTION_CODES.length} audit action codes into docs/Event_Catalog.md §12`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
