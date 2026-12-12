import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';

/**
 * The installer's layout, exercised the way an installed machine sees it.
 *
 * The unit tests run from a source checkout, where the migrations are found by
 * walking up from the module. An installed machine has no source tree: the
 * program lives in its own folder and the bundle has to find the migrations, the
 * schema manifest and the validator JSON from where it sits. This test builds the
 * bundle into a simulated install directory and runs it with a cleaned
 * environment, so a regression in that resolution fails here instead of on a
 * customer's machine.
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const mongod = process.env.SMART_RETAIL_MONGOD_BIN ?? '';
const available = (() => {
  if (mongod) return fs.existsSync(mongod);
  return spawnSync('mongod', ['--version'], { encoding: 'utf-8' }).status === 0;
})();

describe.skipIf(!available)('packaged install layout', () => {
  it(
    'provisions from a simulated install folder with no environment hints',
    () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sros-layout-'));
      const install = path.join(work, 'Smart Retail OS');
      const dataRoot = path.join(work, 'data');
      const outDir = path.join(install, 'binaries', 'provisioner');

      const built = spawnSync('node', [path.join(repoRoot, 'scripts/desktop/build-provisioner.mjs'), '--out', outDir], {
        encoding: 'utf-8',
      });
      expect(built.status, built.stderr).toBe(0);

      const env: NodeJS.ProcessEnv = { ...process.env };
      for (const name of [
        'SMART_RETAIL_MIGRATIONS_DIR',
        'SMART_RETAIL_SCHEMA_MANIFEST',
        'SMART_RETAIL_MONGOD_BIN',
        'SMART_RETAIL_DATA_ROOT',
      ]) {
        delete env[name];
      }

      const run = spawnSync(
        process.execPath,
        [
          path.join(outDir, 'provision.cjs'),
          '--root',
          dataRoot,
          '--mongod',
          mongod || 'mongod',
          '--port',
          '27087',
          '--json-out',
          path.join(work, 'result.json'),
        ],
        { encoding: 'utf-8', env, cwd: work },
      );

      expect(run.status, run.stderr).toBe(0);
      const result = JSON.parse(fs.readFileSync(path.join(work, 'result.json'), 'utf-8')) as {
        ok: boolean;
        schema: { collections: number; indexes: number };
        steps: Array<{ id: string }>;
      };
      expect(result.ok).toBe(true);
      expect(result.schema.collections).toBeGreaterThan(50);
      expect(result.steps.map((step) => step.id)).toContain('schema');
      expect(fs.existsSync(path.join(dataRoot, 'config', 'provisioning-state.json'))).toBe(true);

      fs.rmSync(work, { recursive: true, force: true });
    },
    180_000,
  );
});
