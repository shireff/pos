import { describe, expect, it } from 'vitest';
import {
  findSettingDefinition,
  isSettingEnabled,
  resolveSetting,
  type SettingDefinition,
  type SettingLayerValue,
} from './index';

const EXEMPTION = findSettingDefinition('tax.exemption.enabled')!;

describe('settings resolution', () => {
  it('is off by default, for everyone', () => {
    expect(isSettingEnabled(EXEMPTION, [])).toBe(false);
  });

  it('stays off for a tenant the platform has not allowed, whatever the tenant stored', () => {
    const layers: SettingLayerValue[] = [
      { scope: 'platform', value: false },
      { scope: 'company', value: true },
    ];
    const resolved = resolveSetting(EXEMPTION, layers);
    expect(resolved.value).toBe(false);
    expect(resolved.source).toBe('default');
    expect(resolved.blockedByPlatform).toBe(true);
  });

  it('is off for a tenant whose stored value predates a withdrawn grant', () => {
    const layers: SettingLayerValue[] = [{ scope: 'company', value: true }];
    expect(resolveSetting(EXEMPTION, layers).value).toBe(false);
  });

  it('turns on only when the platform allows it and the owner enables it', () => {
    const layers: SettingLayerValue[] = [
      { scope: 'platform', value: true },
      { scope: 'company', value: true },
    ];
    const resolved = resolveSetting(EXEMPTION, layers);
    expect(resolved.value).toBe(true);
    expect(resolved.source).toBe('company');
    expect(resolved.blockedByPlatform).toBe(false);
  });

  it('keeps a platform-allowed feature off until the owner turns it on', () => {
    const layers: SettingLayerValue[] = [{ scope: 'platform', value: true }];
    expect(isSettingEnabled(EXEMPTION, layers)).toBe(false);
  });

  it('lets a branch override a setting declared overridable to branch, not one that stops at company', () => {
    const branchLevel: SettingDefinition = { ...EXEMPTION, overridableTo: 'branch' };
    expect(
      resolveSetting(branchLevel, [
        { scope: 'platform', value: true },
        { scope: 'company', value: true },
        { scope: 'branch', value: false },
      ]).value,
    ).toBe(false);

    // tax.exemption.enabled stops at company: a branch cannot switch it on for
    // one till while the business is not exempt-enabled as a whole.
    expect(
      resolveSetting(EXEMPTION, [
        { scope: 'platform', value: true },
        { scope: 'company', value: false },
        { scope: 'branch', value: true },
      ]).value,
    ).toBe(false);
  });

  it('declares the exemption switch as a gated boolean that defaults to off', () => {
    expect(EXEMPTION.type).toBe('boolean');
    expect(EXEMPTION.defaultValue).toBe(false);
    expect(EXEMPTION.platformGate).toBe(true);
  });
});
