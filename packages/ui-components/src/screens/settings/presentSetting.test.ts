import { describe, expect, it } from 'vitest';
import { presentSetting } from './presentSetting';
import type { TenantSetting } from '../../store/settingsSlice';

function setting(overrides: Partial<TenantSetting> = {}): TenantSetting {
  return {
    key: 'pos.zatca.enabled',
    value: false,
    source: 'default',
    blockedByPlatform: false,
    label: 'ZATCA e-invoicing',
    description: 'Turn on e-invoicing.',
    type: 'boolean',
    platformGate: true,
    ...overrides,
  };
}

describe('presentSetting', () => {
  it('refuses to switch on a feature the platform has not granted', () => {
    const presentation = presentSetting(setting({ blockedByPlatform: true }));
    expect(presentation.canToggle).toBe(false);
    expect(presentation.checked).toBe(false);
    expect(presentation.hint).toContain('Not enabled for your account');
  });

  it('offers the switch once the platform has granted it', () => {
    const presentation = presentSetting(setting({ blockedByPlatform: false, source: 'default' }));
    expect(presentation.canToggle).toBe(true);
    expect(presentation.checked).toBe(false);
    expect(presentation.hint).toContain('Allowed for your account');
  });

  it('shows an ungated setting at its own value', () => {
    const presentation = presentSetting(
      setting({ platformGate: false, source: 'company', value: true }),
    );
    expect(presentation.canToggle).toBe(true);
    expect(presentation.checked).toBe(true);
    expect(presentation.hint).toBeNull();
  });

  it('treats a grant as a permission, not as the value', () => {
    const presentation = presentSetting(setting({ source: 'platform', value: false }));
    expect(presentation.checked).toBe(false);
    expect(presentation.canToggle).toBe(true);
  });
});
