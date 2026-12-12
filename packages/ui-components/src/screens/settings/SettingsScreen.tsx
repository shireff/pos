import { useEffect } from 'react';
import { useSharedDispatch, useSharedSelector } from '../../store/hooks';
import { fetchSettings, updateSetting, type TenantSetting } from '../../store/settingsSlice';
import { presentSetting } from './presentSetting';

/**
 * What this shop may use.
 *
 * A feature the platform has not granted is listed and explained, not hidden and
 * not switchable: the owner sees it exists, why it is not usable, and who to ask.
 */
function SettingRow({ setting }: { setting: TenantSetting }): React.ReactElement {
  const dispatch = useSharedDispatch();
  const savingKey = useSharedSelector((state) => state.settings.savingKey);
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
        <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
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

export function SettingsScreen(): React.ReactElement {
  const dispatch = useSharedDispatch();
  const { settings, status, error } = useSharedSelector((state) => state.settings);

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
