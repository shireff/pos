import React, { useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../../lib/store/hooks';
import { fetchSettings, updateSetting, type TenantSetting } from '../../lib/store/settingsSlice';

/**
 * What a feature looks like from the shop's side.
 *
 * A gated feature is not the shop's to allow. When the platform has not granted
 * it, this page says so in the feature's own words and disables the control —
 * the owner sees the option exists and why it is not usable, instead of a switch
 * that appears to work. Once the grant is there, turning it on is theirs.
 */
export interface SettingPresentation {
  /** The switch is usable. */
  canToggle: boolean;
  /** What to say under the label when it is not. */
  hint: string | null;
  /** The switch position: a grant is not a value, so a blocked feature is off. */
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
    // Granted, but the owner has not turned it on yet.
    return { canToggle: true, hint: 'Allowed for your account — switch it on to use it.', checked: setting.value === true };
  }
  return { canToggle: true, hint: null, checked: setting.value === true };
}

function SettingRow({ setting }: { setting: TenantSetting }): React.ReactElement {
  const dispatch = useAppDispatch();
  const savingKey = useAppSelector((state) => state.settings.savingKey);
  const presentation = presentSetting(setting);

  return (
    <div className="card" style={{ marginBlockEnd: 'var(--space-3)' }}>
      <div style={{ display: 'flex', gap: 'var(--space-4)', justifyContent: 'space-between' }}>
        <div>
          <h3 className="card-title">{setting.label}</h3>
          <p className="page-subtitle" style={{ marginBlockStart: 'var(--space-1)' }}>
            {setting.description}
          </p>
          {presentation.hint && (
            <p className="page-subtitle" style={{ marginBlockStart: 'var(--space-2)' }}>
              {presentation.hint}
            </p>
          )}
        </div>
        <label className="switch" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <input
            type="checkbox"
            checked={presentation.checked}
            disabled={!presentation.canToggle || savingKey === setting.key}
            onChange={(event) =>
              void dispatch(updateSetting({ key: setting.key, value: event.target.checked }))
            }
          />
          <span>{presentation.checked ? 'On' : 'Off'}</span>
        </label>
      </div>
    </div>
  );
}

export function SettingsPage(): React.ReactElement {
  const dispatch = useAppDispatch();
  const { settings, status, error } = useAppSelector((state) => state.settings);

  useEffect(() => {
    void dispatch(fetchSettings());
  }, [dispatch]);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">
            What this shop may use. Features your provider has not enabled for you are shown but
            cannot be switched on here.
          </p>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {status === 'loading' && settings.length === 0 && <p className="page-subtitle">Loading…</p>}
      {settings.map((setting) => (
        <SettingRow key={setting.key} setting={setting} />
      ))}
    </div>
  );
}
