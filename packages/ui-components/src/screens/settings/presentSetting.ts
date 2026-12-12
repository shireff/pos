import type { TenantSetting } from '../../store/settingsSlice';

/**
 * What the shop may do with a setting it was shown.
 *
 * A gated feature is not the shop's to allow: when the platform has not granted
 * it, the row says so in the feature's own words and the control is disabled.
 * Once the grant is there, turning it on is the owner's.
 */
export interface SettingPresentation {
  canToggle: boolean;
  hint: string | null;
  checked: boolean;
}

export function presentSetting(setting: TenantSetting): SettingPresentation {
  if (setting.platformGate && setting.blockedByPlatform) {
    return {
      canToggle: false,
      hint: 'Not enabled for your account. Contact your provider to add it.',
      checked: false,
    };
  }
  if (setting.platformGate && setting.source === 'default') {
    return {
      canToggle: true,
      hint: 'Allowed for your account — switch it on to use it.',
      checked: setting.value === true,
    };
  }
  return { canToggle: true, hint: null, checked: setting.value === true };
}
