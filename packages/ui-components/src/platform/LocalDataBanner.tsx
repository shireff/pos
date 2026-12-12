import { useT } from '../i18n';
import type { LocalCompanyStatus } from './company-profile-loader';

/**
 * Says out loud that the shop's own database could not be read.
 *
 * A cashier whose local data is unreadable must not be left with a blank
 * currency or a dash: one sentence, in the shop's words, and what to do about
 * it. A fresh install ('empty') is not this case and shows nothing.
 */
export function LocalDataUnavailableBanner({
  localStatus,
}: {
  localStatus: LocalCompanyStatus;
}): React.ReactElement | null {
  const t = useT();
  if (localStatus !== 'unavailable') return null;
  return (
    <div className="error-banner" role="alert" style={{ borderRadius: 0, margin: 0 }}>
      {t('system.localDataUnavailable')}
    </div>
  );
}
