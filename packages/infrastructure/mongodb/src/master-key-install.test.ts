import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getMasterKey } from './encryption';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'keycheck-'));
const keyHex = 'ab'.repeat(96);
fs.mkdirSync(path.join(root, 'config'), { recursive: true });
fs.writeFileSync(path.join(root, 'config', 'master.key'), keyHex, { mode: 0o600 });

describe('master key resolution', () => {
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  it('uses the key the installer wrote in the data folder', async () => {
    const previous = process.env.SMART_RETAIL_DATA_ROOT;
    process.env.SMART_RETAIL_DATA_ROOT = root;
    const key = await getMasterKey();
    process.env.SMART_RETAIL_DATA_ROOT = previous;
    expect(key.toString('hex')).toBe(keyHex);
  });
});
