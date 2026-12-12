#!/usr/bin/env node
/**
 * One command for the first real compliance call.
 *
 * Everything else is already in place: the invoice is built by the sale path's
 * builder, the six checks run before it leaves, and the API records the request
 * and the response verbatim. What this script adds is the only thing that cannot
 * be built - a person's token and a branch that has its compliance certificate -
 * and it refuses loudly when either is missing rather than sending half a call.
 *
 *   ZATCA_TOKEN=<tenant token> ZATCA_BRANCH_ID=<branch> \
 *   ZATCA_API=http://localhost:3001 node scripts/zatca-compliance-run.mjs
 *
 * Writes the API's answer to zatca-compliance-result-<timestamp>.json, including
 * the path of the evidence file the server wrote.
 */
import { writeFileSync } from 'node:fs';

const api = process.env.ZATCA_API ?? 'http://localhost:3001';
const token = process.env.ZATCA_TOKEN;
const branchId = process.env.ZATCA_BRANCH_ID;

const missing = [
  !token ? 'ZATCA_TOKEN (a signed-in tenant user of the client, so the call runs as them)' : null,
  !branchId ? 'ZATCA_BRANCH_ID (the branch whose compliance certificate will be used)' : null,
].filter(Boolean);

if (missing.length > 0) {
  console.error('Nothing was sent. Missing:');
  for (const item of missing) console.error(`  - ${item}`);
  console.error('\nThe compliance certificate itself is not an environment variable: it lives on the branch,');
  console.error('and it only exists after someone takes an OTP from the Fatoora portal and submits it.');
  process.exit(2);
}

const response = await fetch(`${api}/api/v1/e-invoicing/compliance-invoice`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify({ branchId }),
});

const text = await response.text();
let body;
try {
  body = JSON.parse(text);
} catch {
  body = { raw: text };
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = `zatca-compliance-result-${stamp}.json`;
writeFileSync(file, `${JSON.stringify({ status: response.status, body }, null, 2)}\n`, 'utf8');

console.log(`HTTP ${response.status} -> ${file}`);
if (body?.data?.evidencePath) console.log(`Evidence recorded at ${body.data.evidencePath}`);
if (body?.data?.localChecks) {
  for (const finding of body.data.localChecks.findings) {
    console.log(`  ${finding.passed ? 'pass' : 'FAIL'}  ${finding.id}  ${finding.name}`);
  }
}
if (body?.data?.errors?.length) {
  for (const error of body.data.errors) console.log(`  ZATCA: ${error.code} ${error.message}`);
}
if (!response.ok) {
  console.error(body?.error?.message ?? body?.message ?? 'The call failed.');
  process.exit(1);
}
