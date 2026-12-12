#!/usr/bin/env node
/**
 * Fetches and verifies the two binaries the installer must carry, so the
 * machine being installed needs nothing preinstalled:
 *
 *   mongod.exe  the database engine (MongoDB Community, SSPL)
 *   node.exe    the runtime that executes the provisioning bundle
 *
 * Both are pinned by version AND SHA-256. A mismatch aborts; it never falls
 * back to "latest", because an installer that silently changes its database
 * engine between builds is not something a shop can trust.
 *
 * Usage: node scripts/desktop/fetch-vendor-binaries.mjs [--cache DIR]
 */
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const outDir = join(repoRoot, 'apps/desktop/src-tauri/binaries/runtime');
const cacheFlag = process.argv.indexOf('--cache');
const cacheDir = cacheFlag === -1 ? join(repoRoot, 'node_modules/.cache/vendor') : resolve(process.argv[cacheFlag + 1]);

/** Pinned vendor artifacts. Update version and digest together, never one alone. */
const ARTIFACTS = [
  {
    name: 'mongod.exe',
    version: 'mongodb-windows-x86_64-7.0.14',
    url: 'https://fastdl.mongodb.org/windows/mongodb-windows-x86_64-7.0.14.zip',
    sha256: '59aa714af531e2b68ce01fa1be9999435fb9bc2b2002439f3271470113bdf7fe',
    bytes: 620364514,
    entry: 'mongodb-win32-x86_64-windows-7.0.14/bin/mongod.exe',
    license: 'MongoDB Community Server, SSPL-1.0',
  },
  {
    name: 'node.exe',
    version: 'node-v22.24.0-win-x64',
    url: 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-x64.zip',
    sha256: '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366',
    bytes: 35732120,
    entry: 'node-v22.24.0-win-x64/node.exe',
    license: 'Node.js, MIT',
  },
];

function sha256(file) {
  const hash = createHash('sha256');
  hash.update(readFileSync(file));
  return hash.digest('hex');
}

mkdirSync(outDir, { recursive: true });
mkdirSync(cacheDir, { recursive: true });

const manifest = [];
for (const artifact of ARTIFACTS) {
  const cached = join(cacheDir, `${artifact.version}.zip`);
  if (!existsSync(cached)) {
    console.log(`Downloading ${artifact.url}`);
    const result = spawnSync('curl', ['-fsSL', '-o', cached, artifact.url], { stdio: 'inherit' });
    if (result.status !== 0) {
      console.error(`Could not download ${artifact.url}. The installer build needs network access once.`);
      process.exit(1);
    }
  }

  const digest = sha256(cached);
  if (digest !== artifact.sha256) {
    console.error(
      `Checksum mismatch for ${artifact.version}.\n  expected ${artifact.sha256}\n  actual   ${digest}\n` +
        'Refusing to bundle an engine that is not the pinned build.',
    );
    process.exit(1);
  }

  const extract = spawnSync('unzip', ['-o', '-j', cached, artifact.entry, '-d', outDir], {
    encoding: 'utf-8',
  });
  if (extract.status !== 0) {
    console.error(`Could not extract ${artifact.entry} from ${cached}: ${extract.stderr}`);
    process.exit(1);
  }
  const extracted = join(outDir, artifact.name);
  if (!existsSync(extracted)) {
    console.error(`Extraction produced no ${extracted}`);
    process.exit(1);
  }
  manifest.push({ name: artifact.name, version: artifact.version, sha256: artifact.sha256, license: artifact.license });
  console.log(`  ✓ ${artifact.name} ${artifact.version} (sha256 verified)`);
}

writeFileSync(join(outDir, 'vendor.json'), `${JSON.stringify({ artifacts: manifest }, null, 2)}\n`);
console.log(`Vendored binaries in ${outDir}`);
