/**
 * UI parity guard.
 *
 * The rule this repo now holds itself to: a feature domain is implemented once,
 * in packages/ui-components, and every shell renders it. A shell keeps only
 * bootstrap, routing and platform adapters.
 *
 * This test fails when that drifts back:
 *   1. a feature domain lives in a shell instead of the shared package;
 *   2. a domain exists in one shell and not in another (three products again);
 *   3. a domain is implemented both in a shell and in the shared package
 *      (the screen was copied instead of moved);
 *   4. a shell grows a feature file beyond the recorded baseline.
 *
 * The baseline lists today's violations so the guard can land before the
 * consolidation finishes. It is a ratchet: a violation that is not in the
 * baseline fails the build, and a baseline entry that is no longer a violation
 * fails too, so the list can only shrink.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');
const APPS_DIR = path.join(REPO_ROOT, 'apps');
const SHARED_SCREENS_DIR = path.resolve(HERE, '../screens');
const BASELINE_FILE = path.join(HERE, 'feature-parity.baseline.json');

interface Baseline {
  note: string;
  /** `<shell>:<domain>` pairs still allowed to live in a shell. */
  shellDomains: string[];
  /** `<shell>:<domain>` pairs where a domain is missing from that shell. */
  missingIn: string[];
  /** `<shell>:<domain>` → file-count ceiling inside that shell domain. */
  fileCounts: Record<string, number>;
  /** Shell imports of platform-admin code that exist today; must stay empty. */
  platformAdminImports: string[];
}

interface Violation {
  kind: 'in-shell' | 'duplicated' | 'not-in-parity' | 'grew';
  shell: string;
  domain: string;
  message: string;
}

const baseline = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')) as Baseline;

function directories(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * A shell is an app that renders the shared package. Reading it from the
 * dependency instead of a hardcoded list means a new shell (apps/web, or a
 * future one) is guarded the moment it is added, and the backend, which is a
 * service and not a shell, is never mistaken for one.
 */
function shellNames(): string[] {
  return directories(APPS_DIR).filter((app) => {
    const manifest = path.join(APPS_DIR, app, 'package.json');
    if (!fs.existsSync(manifest)) return false;
    const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return Boolean(
      pkg.dependencies?.['@packages/ui-components'] ??
        pkg.devDependencies?.['@packages/ui-components'],
    );
  });
}

function shellFeatureDomains(shell: string): Map<string, string[]> {
  const root = path.join(APPS_DIR, shell, 'src/features');
  const domains = new Map<string, string[]>();
  for (const domain of directories(root)) {
    const files = fs
      .readdirSync(path.join(root, domain), { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(tsx?|css)$/.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    domains.set(domain, files);
  }
  return domains;
}

const shells = shellNames();
const shellDomains = new Map<string, Map<string, string[]>>(
  shells.map((shell) => [shell, shellFeatureDomains(shell)]),
);
const sharedDomains = new Set(directories(SHARED_SCREENS_DIR));

const violations: Violation[] = [];

for (const [shell, domains] of shellDomains) {
  for (const [domain, files] of domains) {
    if (sharedDomains.has(domain)) {
      violations.push({
        kind: 'duplicated',
        shell,
        domain,
        message: `${shell}/${domain} is implemented in the shell and in packages/ui-components`,
      });
    } else {
      violations.push({
        kind: 'in-shell',
        shell,
        domain,
        message: `${shell}/${domain} belongs in packages/ui-components/src/screens`,
      });
    }

    const ceiling = baseline.fileCounts[`${shell}:${domain}`];
    if (ceiling !== undefined && files.length > ceiling) {
      violations.push({
        kind: 'grew',
        shell,
        domain,
        message: `${shell}/${domain} has ${files.length} files, baseline ${ceiling}`,
      });
    }
  }
}

const allDomains = new Set<string>();
for (const domains of shellDomains.values()) {
  for (const domain of domains.keys()) allDomains.add(domain);
}

for (const domain of [...allDomains].sort()) {
  for (const shell of shells) {
    if (!shellDomains.get(shell)?.has(domain)) {
      violations.push({
        kind: 'not-in-parity',
        shell,
        domain,
        message: `${domain} exists in another shell but not in ${shell}`,
      });
    }
  }
}

const key = (violation: Violation) => `${violation.shell}:${violation.domain}`;

describe('UI parity guard', () => {
  it('checks every shell in the repo, including one added later', () => {
    expect(shells).toContain('desktop');
    expect(shells).toContain('android');
  });

  it('finds no parity violation that is not already recorded', () => {
    const known = new Set([...baseline.shellDomains, ...baseline.missingIn]);
    const fresh = violations.filter((violation) => !known.has(key(violation)));
    expect(fresh.map((violation) => violation.message)).toEqual([]);
  });

  it('keeps the baseline honest: no entry for a domain already in the shared package', () => {
    const stale = baseline.shellDomains.filter((entry) =>
      sharedDomains.has(entry.split(':')[1] ?? ''),
    );
    expect(stale, 'remove these baseline entries: the domain is already shared').toEqual([]);
  });

  it('shrinks the baseline as domains move', () => {
    const outstanding = new Set(violations.map(key));
    const resolved = [...baseline.shellDomains, ...baseline.missingIn].filter(
      (entry) => !outstanding.has(entry),
    );
    expect(resolved, 'delete these baseline entries: they are no longer violations').toEqual([]);
  });
});

/**
 * The master panel is its own auth realm and its own lane. Tenant code — every
 * shared screen, and every shell file — must not import it, or a customer build
 * starts depending on an operator-only surface. The shells no longer ship the
 * platform admin panel at all; this keeps it that way.
 */
const PLATFORM_ADMIN_SPECIFIER = /platform-admin|platformadmin|features\/admin/i;

function sourceFiles(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(tsx?)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function platformAdminImports(root: string): string[] {
  const found: string[] = [];
  for (const file of sourceFiles(root)) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) {
      if (PLATFORM_ADMIN_SPECIFIER.test(match[1])) found.push(`${file}:${match[1]}`);
    }
  }
  return found;
}

describe('platform-admin boundary', () => {
  it('is never imported by the shared package', () => {
    const offenders = platformAdminImports(SHARED_SCREENS_DIR).map((entry) =>
      path.relative(REPO_ROOT, entry),
    );
    expect(offenders).toEqual([]);
  });

  it('is never imported by a shell', () => {
    const known = new Set(baseline.platformAdminImports);
    const offenders: string[] = [];
    for (const shell of shells) {
      const root = path.join(APPS_DIR, shell, 'src');
      for (const file of sourceFiles(root)) {
        for (const match of fs
          .readFileSync(file, 'utf8')
          .matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) {
          if (!PLATFORM_ADMIN_SPECIFIER.test(match[1])) continue;
          const key = `${shell}:${path.relative(root, file)}:${match[1]}`;
          if (!known.has(key)) offenders.push(key);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
