/**
 * How a setting is presented to the shop's owner.
 *
 * The rule under test: a feature the platform has not granted is visible and
 * explained, and its control is disabled — never a switch that looks live and
 * does nothing. A granted feature the owner has not turned on yet is theirs to
 * switch on, and says so.
 */
import { describe, expect, it } from 'vitest';
import { presentSetting } from './SettingsPage';
import type { TenantSetting } from '../../lib/store/settingsSlice';

function setting(overrides: Partial<TenantSetting>): TenantSetting {
  return {
    key: 'tax.zatca.enabled',
    value: false,
    source: 'default',
    blockedByPlatform: false,
    label: 'ZATCA e-invoicing',
    description: 'Allowed by the platform per client, then turned on by the owner.',
    type: 'boolean',
    platformGate: true,
    ...overrides,
  };
}

describe('presenting a setting to the owner', () => {
  it('disables a gated feature whose grant is missing and explains why', () => {
    const presentation = presentSetting(
      setting({ platformGate: true, blockedByPlatform: true, value: false }),
    );

    expect(presentation.canToggle).toBe(false);
    expect(presentation.checked).toBe(false);
    expect(presentation.hint).toMatch(/not enabled for your account/i);
  });

  it('lets the owner switch on a granted feature that is not on yet', () => {
    const presentation = presentSetting(
      setting({ platformGate: true, blockedByPlatform: false, source: 'default', value: false }),
    );

    expect(presentation.canToggle).toBe(true);
    expect(presentation.checked).toBe(false);
    expect(presentation.hint).toMatch(/allowed for your account/i);
  });

  it('shows a granted feature the owner already turned on as on, with no nag', () => {
    const presentation = presentSetting(
      setting({ platformGate: true, blockedByPlatform: false, source: 'company', value: true }),
    );

    expect(presentation).toEqual({ canToggle: true, hint: null, checked: true });
  });

  it('treats an ungated setting as the owner’s to change', () => {
    const presentation = presentSetting(
      setting({
        key: 'pos.saleOverride.enabled',
        platformGate: false,
        blockedByPlatform: false,
        source: 'company',
        value: true,
      }),
    );

    expect(presentation).toEqual({ canToggle: true, hint: null, checked: true });
  });

  it('never reports a blocked feature as on, whatever value is stored', () => {
    const presentation = presentSetting(
      setting({ platformGate: true, blockedByPlatform: true, value: true }),
    );

    expect(presentation.checked).toBe(false);
    expect(presentation.canToggle).toBe(false);
  });
});
