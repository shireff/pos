import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { formatBytes } from './paths';
import { nearestExistingAncestor, runPreflight } from './preflight';

function tempRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sros-preflight-'));
}

describe('pre-flight gate', () => {
  it('passes when the folder is writable and the space is there', async () => {
    const root = path.join(tempRoot(), 'SmartRetailOS');
    const result = await runPreflight({ root, requiredBytes: 1024 });
    expect(result.ok).toBe(true);
    // The gate must not create the folder it is only checking.
    expect(fs.existsSync(root)).toBe(false);
    expect(result.message).toContain('Ready to install');
  });

  it('refuses when the space is not there and names the requirement', async () => {
    const root = path.join(tempRoot(), 'SmartRetailOS');
    const result = await runPreflight({ root, requiredBytes: 10 * 1024 ** 4 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('Nothing has been written');
    expect(result.message).toContain(formatBytes(10 * 1024 ** 4));
    expect(fs.existsSync(root)).toBe(false);
  });

  it('refuses a path that is a file', async () => {
    const file = path.join(tempRoot(), 'not-a-folder');
    fs.writeFileSync(file, 'x');
    const result = await runPreflight({ root: file, requiredBytes: 1 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('is a file');
  });

  it('refuses a drive root', async () => {
    const result = await runPreflight({ root: path.parse(process.cwd()).root, requiredBytes: 1 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('drive root');
  });

  it('finds the nearest existing ancestor', () => {
    const root = tempRoot();
    expect(nearestExistingAncestor(path.join(root, 'a', 'b', 'c'))).toBe(root);
  });
});
