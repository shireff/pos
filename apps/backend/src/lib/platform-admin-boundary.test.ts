/**
 * The console's implementation must not be reachable from tenant code
 * (Architecture.md §3.1, Security.md §11.1).
 *
 * The realm gate stops a tenant *request* from reaching an admin endpoint. This
 * test covers the other direction: no tenant-side module may import the admin
 * application package, the admin domain package, or the admin-only backend
 * modules. A route that could call `SetClientPosLimits` directly would not need
 * a token at all.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO = resolve(__dirname, '../../../..');

/** Where tenant-facing code lives. */
const TENANT_ROOTS = [
  'apps/backend/src/app/api/v1',
  'apps/backend/src/app/api/auth',
  'apps/backend/src/app/api/subscription',
  'apps/backend/src/app/api/devices',
  'apps/desktop/src',
  'apps/android/src',
];

/** What tenant code must never import. */
const FORBIDDEN = [
  '@packages/application-platform-admin',
  '@packages/domain-platform-admin',
  'lib/platform-admin-actor',
  'lib/platform-admin-services',
  'lib/platform-admin-clients',
  'lib/platform-admin-audit',
  'lib/platform-admin-printing',
];

function walk(dir: string, files: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return files;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (entry === 'node_modules' || entry === 'dist') continue;
    if (statSync(full).isDirectory()) walk(full, files);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) files.push(full);
  }
  return files;
}

describe('platform-admin import boundary', () => {
  it('no tenant-side module imports the console implementation', () => {
    const offenders: string[] = [];

    for (const root of TENANT_ROOTS) {
      const absolute = join(REPO, root);

      for (const file of walk(absolute)) {
        const source = readFileSync(file, 'utf8');
        for (const specifier of FORBIDDEN) {
          if (source.includes(`from '${specifier}`) || source.includes(`from "${specifier}`)) {
            offenders.push(`${file.replace(REPO + '/', '')} imports ${specifier}`);
          }
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('the admin routes are the only place the console modules are imported', () => {
    const importers = walk(join(REPO, 'apps/backend/src'))
      .filter((file) => !file.includes('/api/platform-admin/'))
      .filter((file) => {
        const source = readFileSync(file, 'utf8');
        return FORBIDDEN.some(
          (specifier) =>
            source.includes(`from '${specifier}`) || source.includes(`from "${specifier}`),
        );
      })
      .map((file) => file.replace(REPO + '/', ''));

    // rbac.ts and errors.ts define the gate itself; everything else belongs to
    // the admin surface.
    // Outside the admin routes, only the admin modules themselves may reference
    // the console packages.
    expect(importers.sort()).toEqual(
      [
        // The licensing lane's own audit trail reuses the platform-admin
        // action type; it is not part of the console.
        'apps/backend/src/lib/license-audit.ts',
        'apps/backend/src/lib/platform-admin-actor.ts',
        'apps/backend/src/lib/platform-admin-audit.ts',
        'apps/backend/src/lib/platform-admin-clients.ts',
        'apps/backend/src/lib/platform-admin-services.ts',
        // The license audit recorder writes license decisions into the same
        // append-only cross-tenant trail (Security.md §11.4). It is a platform
        // writer, not tenant code, so it belongs on this list; tenant modules
        // still may not import the console.
        'apps/backend/src/lib/license-audit.ts',
      ].sort(),
    );
  });
});
