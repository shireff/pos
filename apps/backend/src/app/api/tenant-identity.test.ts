/**
 * The structural rule: a session value comes from the token, never from the
 * request.
 *
 * Six of the defects this audit fixed were the same mistake in six places — a
 * route that took `companyId` (or the acting user) from the body, the query
 * string or a client header instead of the verified token. One of them, the sync
 * conflict resolve route, ran no gate at all. Each was found by reading, which
 * means the next one will ship the same way.
 *
 * This test walks every tenant route in the tree and fails on the shape of the
 * mistake, so a new route cannot repeat it:
 *
 *   1. no write handler (POST/PUT/PATCH/DELETE) may read an identity field off
 *      request data — body, parsed body, or query string;
 *   2. no route may sign a record with a literal user id or fall back to one;
 *   3. every write handler must reach a gate (a permission assert, or the auth
 *      context) — the shape of the unauthenticated resolve route.
 *
 * A route that legitimately needs one of these must say so in ALLOWED below,
 * with the reason. An entry there is a claim a reviewer can check, which is the
 * point: the alternative is that nobody looks.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const APP_DIR = join(__dirname);
const TENANT_API_ROOT = join(APP_DIR, 'v1');

interface Violation {
  file: string;
  rule: string;
  line: string;
}

interface Allowance {
  /** Why this route is allowed to look the way it does. */
  reason: string;
  /** Which rules the reason covers. */
  rules: string[];
}

/**
 * Every entry here is a route that matches a rule and does not break it.
 */
const ALLOWED: Record<string, Allowance> = {
  'v1/products/route.ts': {
    reason:
      'The hit is a guard, not a source: the create handler refuses a body companyId that disagrees with the token before writing anything.',
    rules: ['identity-from-request'],
  },
};

/** Identity fields that only a session may supply. */
const IDENTITY_FIELDS = 'companyId|tenantId|requestedByUserId|createdByUserId|actorId';

/** Variables that hold request data. `input` is excluded: it names port arguments. */
const REQUEST_HOLDERS = 'body|data|payload|record|requestBody|parsed\\.data|d';

const RULES: { id: string; pattern: RegExp; what: string }[] = [
  {
    id: 'identity-from-request',
    pattern: new RegExp(`\\b(${REQUEST_HOLDERS})\\s*\\.\\s*(${IDENTITY_FIELDS})\\b`),
    what: 'an identity field is read from request data',
  },
  {
    id: 'identity-from-query',
    pattern: new RegExp(`searchParams\\.get\\(\\s*['"](companyId|tenantId)['"]\\s*\\)`),
    what: 'the company is read from the query string',
  },
  {
    id: 'identity-from-header',
    pattern: /headers\.get\(\s*['"]x-(actor|user|company)-id['"]\s*\)/,
    what: 'identity is read from a client header',
  },
  {
    id: 'literal-actor',
    pattern: new RegExp(
      `(requestedByUserId|createdByUserId|actorId|resolvedByUserId)\\s*:\\s*['"]|\\?\\?\\s*['"](user-1|system|admin)['"]`,
    ),
    what: 'a record is signed with a literal user id, or falls back to one',
  },
];

function routeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      routeFiles(path, out);
    } else if (entry === 'route.ts' || entry === 'route.tsx') {
      out.push(path);
    }
  }
  return out;
}

/** The handler bodies a file declares itself, ignoring pure re-exports. */
function declaredHandlers(source: string): string[] {
  const methods = ['POST', 'PUT', 'PATCH', 'DELETE'];
  return methods.filter((method) =>
    new RegExp(`export\\s+(async\\s+)?function\\s+${method}\\b|export\\s+const\\s+${method}\\b`).test(
      source,
    ),
  );
}

function scan(): Violation[] {
  const violations: Violation[] = [];

  for (const file of routeFiles(TENANT_API_ROOT)) {
    const rel = relative(APP_DIR, file).replace(/\\/g, '/');
    const source = readFileSync(file, 'utf8');
    const allowance = ALLOWED[rel];
    const lines = source.split('\n');

    for (const rule of RULES) {
      if (allowance?.rules.includes(rule.id)) continue;
      lines.forEach((line, index) => {
        if (rule.pattern.test(line)) {
          violations.push({ file: rel, rule: rule.id, line: `${index + 1}: ${line.trim()}` });
        }
      });
    }

    // Rule 3: every write handler a file declares must reach a gate.
    const handlers = declaredHandlers(source);
    if (handlers.length > 0) {
      const reachesGate =
        /assert[A-Za-z]*Permission|requirePermission|requirePlatformAdmin|getAuthContext|getCompanyId|getActorId/.test(
          source,
        );
      if (!reachesGate) {
        violations.push({
          file: rel,
          rule: 'ungated-write',
          line: `declares ${handlers.join('/')} and reaches no gate`,
        });
      }
    }
  }

  return violations;
}

describe('tenant routes take identity from the token', () => {
  it('no route reads an identity field from the request', () => {
    const violations = scan().filter((v) => v.rule !== 'ungated-write');

    expect(
      violations,
      violations.map((v) => `${v.file} [${v.rule}] ${v.line}`).join('\n'),
    ).toEqual([]);
  });

  it('every write handler reaches a gate', () => {
    const violations = scan().filter((v) => v.rule === 'ungated-write');

    expect(
      violations,
      violations.map((v) => `${v.file} ${v.line}`).join('\n'),
    ).toEqual([]);
  });

  it('scans the routes, not an empty list', () => {
    // A test that walks nothing passes for the wrong reason.
    const files = routeFiles(TENANT_API_ROOT);
    expect(files.length).toBeGreaterThan(100);
  });

  it('every allowance names a reason and the rules it covers', () => {
    for (const [file, allowance] of Object.entries(ALLOWED)) {
      expect(allowance.reason.length, `${file} has no reason`).toBeGreaterThan(20);
      expect(allowance.rules.length, `${file} covers no rule`).toBeGreaterThan(0);
    }
  });
});
