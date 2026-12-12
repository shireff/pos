import { useEffect } from 'react';
import { useT, useLocale } from '../../i18n';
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

export const LOCALE_STORAGE_KEY = 'pos.locale';

/**
 * The language control.
 *
 * The owner changes it once and every screen follows, in the language's own
 * direction, without a restart. It is written to the device so a reload keeps
 * it, and the shells prefer this choice over the company default; moving it to
 * the company document is the next step, and it is one call when that endpoint
 * exists.
 */
function LanguageControl(): React.ReactElement {
  const t = useT();
  const { locale, setLocale } = useLocale();

  const choose = (next: 'ar' | 'en') => {
    setLocale(next);
    document.documentElement.lang = next;
    document.documentElement.dir = next === 'ar' ? 'rtl' : 'ltr';
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // A device that refuses storage still switches for this session.
    }
  };

  return (
    <div className="card" style={{ padding: 'var(--space-4)', marginBlockEnd: 'var(--space-4)' }}>
      <strong>{t('common.language')}</strong>
      <div className="row" style={{ gap: 'var(--space-2)', marginBlock: 'var(--space-2)' }}>
        <button
          type="button"
          className={locale === 'ar' ? 'btn btn-primary' : 'btn btn-secondary'}
          onClick={() => choose('ar')}
        >
          {t('common.languageArabic')}
        </button>
        <button
          type="button"
          className={locale === 'en' ? 'btn btn-primary' : 'btn btn-secondary'}
          onClick={() => choose('en')}
        >
          {t('common.languageEnglish')}
        </button>
      </div>
      <p className="section-label" style={{ margin: 0 }}>{t('settings.languageHint')}</p>
    </div>
  );
}

export function SettingsScreen(): React.ReactElement {
  const t = useT();
  const dispatch = useSharedDispatch();
  const { settings, status, error } = useSharedSelector((state) => state.settings);

  useEffect(() => {
    void dispatch(fetchSettings());
  }, [dispatch]);

  // A value the master panel changed arrives on the transport the sync layer
  // declares; the screen asks again when the window is brought back to the
  // front, which is the fallback for a till that was offline when it changed.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'hidden') void dispatch(fetchSettings());
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [dispatch]);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('settings.title')}</h1>
          <p className="page-subtitle">{t('settings.subtitle')}</p>
        </div>
      </div>

      <LanguageControl />

      {error && <div className="error-banner">{error}</div>}
      {status === 'loading' && settings.length === 0 && (
        <p className="page-subtitle">{t('common.loading')}</p>
      )}
      {settings.map((setting) => (
        <SettingRow key={setting.key} setting={setting} />
      ))}
    </div>
  );
}
