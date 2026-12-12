import { describe, expect, it } from 'vitest';
import { findSettingDefinition, resolveSetting } from './index';

/**
 * The ZATCA switch is the platform's.
 *
 * This is the rule the whole feature turns on, and it belongs in the settings
 * model rather than in a screen: a tenant that could enable the integration would
 * be taking on a cost it has not been sold, and a screen that forgot to check
 * would be enough to let it.
 */
describe('zatca.e_invoicing.enabled', () => {
  const definition = findSettingDefinition('zatca.e_invoicing.enabled');

  it('is declared, off by default, and gated by the platform', () => {
    expect(definition).not.toBeNull();
    expect(definition!.defaultValue).toBe(false);
    expect(definition!.platformGate).toBe(true);
    expect(definition!.overridableTo).toBe('branch');
  });

  it('stays off for a tenant that switches it on by itself', () => {
    const resolved = resolveSetting(definition!, [{ scope: 'branch', value: true }]);
    expect(resolved.value).toBe(false);
    expect(resolved.blockedByPlatform).toBe(true);
  });

  it('turns on for a branch once the platform has allowed it', () => {
    const resolved = resolveSetting(definition!, [
      { scope: 'platform', value: true },
      { scope: 'branch', value: true },
    ]);
    expect(resolved.value).toBe(true);
    expect(resolved.source).toBe('branch');
    expect(resolved.blockedByPlatform).toBe(false);
  });

  it('stays off for a branch nobody configured, even with the platform gate open', () => {
    const resolved = resolveSetting(definition!, [{ scope: 'platform', value: true }]);
    expect(resolved.value).toBe(false);
  });
});

describe('the printing gate', () => {
  it('is one gate for the whole print lane, granted by the platform', () => {
    const definition = findSettingDefinition('printing.enabled');
    expect(definition).not.toBeNull();
    // One gate, not one per document: which document a person may print is a
    // role permission, and a shop either has printing set up or it does not.
    expect(definition?.platformGate).toBe(true);
    expect(definition?.type).toBe('boolean');
    expect(definition?.defaultValue).toBe(false);
  });

  it('is refused to a tenant that switches it on without the platform grant', () => {
    const definition = findSettingDefinition('printing.enabled')!;
    const refused = resolveSetting(definition, [{ scope: 'company', value: true }]);
    expect(refused.value).toBe(false);
    expect(refused.blockedByPlatform).toBe(true);
  });

  it('turns on for the client once the platform has granted it and the owner switched it on', () => {
    const definition = findSettingDefinition('printing.enabled')!;
    const granted = resolveSetting(definition, [
      { scope: 'platform', value: true },
      { scope: 'company', value: true },
    ]);
    expect(granted.value).toBe(true);
    expect(granted.source).toBe('company');
    expect(granted.blockedByPlatform).toBe(false);
  });

  it('stays off for a client the platform granted it to but whose owner has not switched it on', () => {
    const definition = findSettingDefinition('printing.enabled')!;
    expect(resolveSetting(definition, [{ scope: 'platform', value: true }]).value).toBe(false);
  });
});
