#!/usr/bin/env node
/**
 * Writes the audit action code table into docs/Event_Catalog.md §12 from
 * packages/domain/audit/src/audit-action-codes.ts, so the code list and the
 * documentation cannot drift. Run: node scripts/generate-audit-catalog.mjs
 *
 * The drift test (audit-action-codes.test.ts) renders the same table and fails
 * when the file on disk differs, so a forgotten regeneration is a red test.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const START = '<!-- AUDIT-ACTION-CODES:START -->';
const END = '<!-- AUDIT-ACTION-CODES:END -->';
const DOC = path.join(ROOT, 'docs/Event_Catalog.md');
const SOURCE = path.join(ROOT, 'packages/domain/audit/src/audit-action-codes.ts');

// Read the table straight from the source so this script needs no build step.
const source = fs.readFileSync(SOURCE, 'utf8');
const entries = [...source.matchAll(
  /\{\s*code: '([^']+)',\s*category: '([^']+)',\s*event: '([^']+)',\s*description: '([^']+)',\s*\}/g,
)].map(([, code, category, event, description]) => ({ code, category, event, description }));

if (entries.length === 0) {
  throw new Error('No audit action codes parsed from audit-action-codes.ts');
}

const header = '| Code | Category | Catalog event | What it records |\n|---|---|---|---|';
const rows = entries.map(
  (e) => `| \`${e.code}\` | ${e.category} | ${e.event} | ${e.description} |`,
);
const block = [START, header, ...rows, END].join('\n');

let doc = fs.readFileSync(DOC, 'utf8');
if (doc.includes(START) && doc.includes(END)) {
  doc = doc.slice(0, doc.indexOf(START)) + block + doc.slice(doc.indexOf(END) + END.length);
} else {
  doc = doc.trimEnd() + `

## 12. Audit Action Code Index

Generated from \`packages/domain/audit/src/audit-action-codes.ts\` by
\`scripts/generate-audit-catalog.mjs\`. Every entry written to \`audit_entries\`
carries one of these codes; a code with no entry here, or an entry with no code,
fails \`audit-action-codes.test.ts\`.

${block}
`;
}
fs.writeFileSync(DOC, doc);
console.log(`Wrote ${entries.length} audit action codes into docs/Event_Catalog.md §12`);
