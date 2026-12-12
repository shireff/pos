import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildDefaultConfig, ensureMasterKey, readDesktopConfig, writeDesktopConfig } from './config';
import { DEFAULT_DATA_ROOT, layoutFor, resolveDataRoot } from './paths';
import { resolveRuntimeEnvironment } from './cloud-config';

describe('desktop configuration', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sros-config-'));
  const layout = layoutFor(root);

  it('defaults to C:\\SmartRetailOS on Windows', () => {
    expect(resolveDataRoot({}, 'win32')).toBe(DEFAULT_DATA_ROOT);
  });

  it('honours the documented override', () => {
    expect(resolveDataRoot({ SMART_RETAIL_DATA_ROOT: '/srv/shop' }, 'win32')).toBe('/srv/shop');
  });

  it('keeps the creation time across rewrites', () => {
    const first = writeDesktopConfig(layout, buildDefaultConfig(layout, { now: new Date('2026-01-01') }));
    const second = writeDesktopConfig(layout, buildDefaultConfig(layout));
    expect(second.createdAt).toBe(first.createdAt);
    expect(readDesktopConfig(layout)?.database.name).toBe('smart_retail_os');
  });

  it('generates the encryption key once and reuses it', () => {
    const first = ensureMasterKey(layout);
    const second = ensureMasterKey(layout);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.keyHex).toBe(first.keyHex);
    expect(first.keyHex).toHaveLength(192);
  });

  it('runs with no cloud configured', () => {
    const config = buildDefaultConfig(layout);
    const runtime = resolveRuntimeEnvironment(config, 'ab'.repeat(96));
    expect(runtime.cloudEnabled).toBe(false);
    expect(runtime.local.MONGODB_URI).toBe('mongodb://127.0.0.1:27017');
    expect(Object.keys(runtime.cloud)).toEqual([]);
  });

  it('adds cloud variables only when configured', () => {
    const config = buildDefaultConfig(layout, {
      cloud: { supabaseUrl: 'https://example.supabase.co', supabaseKey: 'key' },
    });
    const runtime = resolveRuntimeEnvironment(config);
    expect(runtime.cloudEnabled).toBe(true);
    expect(runtime.local.MONGODB_URI).toBe('mongodb://127.0.0.1:27017');
  });
});
