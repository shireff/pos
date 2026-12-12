import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { formatDoctorReport, runDoctor } from './doctor';
import { buildDefaultConfig, writeDesktopConfig } from './config';
import { layoutFor } from './paths';
import { provisionLocalInstance } from './provision';

const mongod = process.env.SMART_RETAIL_MONGOD_BIN ?? '';
const available = (() => {
  if (mongod) return fs.existsSync(mongod);
  return spawnSync('mongod', ['--version'], { encoding: 'utf-8' }).status === 0;
})();

describe('installation check on an unprovisioned folder', () => {
  it('fails with the same message the app shows', async () => {
    const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sros-doctor-')), 'SmartRetailOS');
    const report = await runDoctor({ root });
    expect(report.ok).toBe(false);
    expect(report.failure).toContain('does not exist');
    expect(formatDoctorReport(report)).toContain('RESULT: FAIL');
  });
});

describe.skipIf(!available)('installation check on a provisioned folder', () => {
  it(
    'reports the currency and language from the local company row',
    async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sros-doctor-'));
      const layout = layoutFor(root);
      await provisionLocalInstance({
        root,
        mongodPath: mongod || undefined,
        port: 27089,
        mode: 'process',
      });

      const config = buildDefaultConfig(layout, { port: 27089 });
      writeDesktopConfig(layout, config);

      const { MongoClient } = await import('mongodb');
      const client = new MongoClient(config.database.uri);
      await client.connect();
      await client.db(config.database.name).collection('companies').insertOne({
        _id: 'shop-1',
        name: 'El Obour Market',
        business_type: 'grocery',
        default_currency: 'EGP',
        default_language: 'ar',
        timezone: 'Africa/Cairo',
        created_at: new Date(),
      });
      await client.close();

      const report = await runDoctor({ root });
      expect(report.ok).toBe(true);
      expect(report.expected).toEqual({
        currency: 'EGP',
        language: 'ar',
        timezone: 'Africa/Cairo',
      });
      const text = formatDoctorReport(report);
      expect(text).toContain('EGP (from the local row)');
      expect(text).toContain('RESULT: PASS');

      fs.rmSync(root, { recursive: true, force: true });
    },
    180_000,
  );
});
