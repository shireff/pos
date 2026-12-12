import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildDefaultConfig, ensureMasterKey, writeDesktopConfig } from './config';
import { layoutFor } from './paths';
import { assertDataRootReady, DataRootUnavailableError } from './startup-guard';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sros-guard-'));
});

function install(layout = layoutFor(root)): void {
  for (const dir of [layout.root, layout.dataDir, layout.configDir]) fs.mkdirSync(dir, { recursive: true });
  writeDesktopConfig(layout, buildDefaultConfig(layout));
  ensureMasterKey(layout);
  fs.writeFileSync(path.join(layout.dataDir, 'WiredTiger'), 'data');
  fs.writeFileSync(layout.stateFile, '{}');
}

describe('startup guard', () => {
  it('accepts a provisioned folder', () => {
    install();
    expect(assertDataRootReady(root).config.database.name).toBe('smart_retail_os');
  });

  it('refuses a missing folder and says it will not create a second database', () => {
    const missing = path.join(root, 'gone');
    try {
      assertDataRootReady(missing);
      throw new Error('the guard did not refuse');
    } catch (error) {
      expect(error).toBeInstanceOf(DataRootUnavailableError);
      expect((error as DataRootUnavailableError).problem).toBe('missing');
      expect((error as DataRootUnavailableError).userMessage).toContain(
        'will not create a second, empty database',
      );
      expect(fs.existsSync(missing)).toBe(false);
    }
  });

  it('refuses a folder whose database files are gone', () => {
    install();
    fs.rmSync(layoutFor(root).dataDir, { recursive: true, force: true });
    expect(() => assertDataRootReady(root)).toThrow(/database folder/i);
  });

  it('refuses an empty database folder', () => {
    install();
    for (const file of fs.readdirSync(layoutFor(root).dataDir)) {
      fs.rmSync(path.join(layoutFor(root).dataDir, file));
    }
    expect(() => assertDataRootReady(root)).toThrow(/empty/i);
  });

  it('refuses a folder that was never provisioned', () => {
    fs.mkdirSync(root, { recursive: true });
    expect(() => assertDataRootReady(root)).toThrow(/not been provisioned/i);
  });
});
