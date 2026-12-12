import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { runOfflineProof } from './offline-proof';

/**
 * The offline proof, as a test.
 *
 * It provisions a real MongoDB instance in a temporary folder and sells against
 * it with every non-loopback connection refused. It needs a mongod binary:
 * SMART_RETAIL_MONGOD_BIN, or mongod on PATH. Without one it skips rather than
 * pretending to have checked anything.
 */
const mongod = process.env.SMART_RETAIL_MONGOD_BIN ?? '';
const available = (() => {
  if (mongod) return fs.existsSync(mongod);
  return spawnSync('mongod', ['--version'], { encoding: 'utf-8' }).status === 0;
})();

describe.skipIf(!available)('offline provisioning proof', () => {
  it(
    'provisions, sells, prints, queues for reconcile and upgrades without a network',
    async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sros-proof-test-'));
      try {
        const report = await runOfflineProof({
          root,
          mongodPath: mongod || undefined,
          port: 27081,
        });
        expect(report.steps.map((step) => step.id)).toEqual([
          'provision',
          'seed',
          'sale',
          'persist',
          'print',
          'reconcile-queued',
          'reconcile-acked',
          'upgrade',
          'startup-guard',
        ]);
        expect(report.sale?.status).toBe('completed');
        expect(report.sale?.grandTotalPiasters).toBe(10000);
        expect(report.sale?.receiptBytes).toBeGreaterThan(0);
        expect(report.sale?.outboxPendingBefore).toBe(1);
        expect(report.sale?.outboxPendingAfterAck).toBe(0);
        expect(report.provision?.runtime.cloudEnabled).toBe(false);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
    180_000,
  );
});

describe.skipIf(available)('offline provisioning proof (skipped)', () => {
  it('needs a mongod binary', () => {
    expect(available).toBe(false);
  });
});
