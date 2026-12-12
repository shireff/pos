import React, { useEffect } from 'react';
import { LicenseStatusPanel } from '@packages/ui-components';
import { useAppDispatch, useAppSelector } from '../../lib/store/hooks';
import { fetchLicense, requestLicense } from '../../lib/store/licenseSlice';

/**
 * The shop's own view of its license, in the company settings.
 *
 * A client sends the request from here, from its own settings, and from here it
 * can see that the request is waiting on approval rather than broken. Nothing on
 * this screen approves anything: approval is the master panel's.
 */
export function LicenseSettingsPage(): React.ReactElement {
  const dispatch = useAppDispatch();
  const license = useAppSelector((state) => state.license);

  useEffect(() => {
    void dispatch(fetchLicense());
  }, [dispatch]);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{license.displayName}</h1>
        </div>
      </div>
      <LicenseStatusPanel
        licenseNumber={license.license?.licenseNumber}
        validFrom={license.license?.validFrom}
        validTo={license.license?.validTo}
        busy={license.status === 'loading'}
        onRequest={() => void dispatch(requestLicense())}
        error={license.error}
      />
    </div>
  );
}
