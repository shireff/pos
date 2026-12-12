import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../lib/auth';
import { handleApiError } from '../../../lib/errors';
import { getLicenseDeps } from '../../../lib/license-deps';
import { serializeLicense } from '../../../lib/license-serializer';
import { loadInstalledLicense } from '../../../lib/installed-license';
import { clearInstalledLicense, refreshInstalledLicense } from '../../../lib/license-renewal';
import { licenseFingerprint } from '../../../lib/license-delivery';
import { resolveTenantDisplayName } from '@packages/domain-billing';

/**
 * GET /api/license
 *
 * The tenant's own license, the name every surface should show, and — when the
 * license is active — the signed offline snapshot a desktop or Android install
 * stores so it can keep selling with no network.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const deps = getLicenseDeps();
    const result = await deps.getCompanyLicense.execute({ companyId });
    const asOf = deps.clock.now();
    const companyName = (await deps.companies.getCompany(companyId))?.name ?? null;

    // An installation with no internet has no license row to read; the file the
    // installer placed in the data folder is the license, and it is verified here
    // with the public key only before it is served.
    const installed = result.license ? null : await loadInstalledLicense(companyId, asOf);
    const license = result.license ?? installed?.license ?? null;

    // Renewal without a human at the shop: when the row has moved on (a later
    // validTo, a new name, new limits) the file on disk is re-signed and replaced
    // before it is served, so the device picks the fresh one up on its next read.
    let offlineLicense = result.offlineLicense ?? installed?.file ?? null;
    if (result.license) {
      if (result.offlineLicense) {
        offlineLicense = (await refreshInstalledLicense(result.license, asOf)).file;
      } else {
        // Not active: an installed file that still says otherwise must go.
        clearInstalledLicense();
        offlineLicense = null;
      }
    }

    // The master panel's "did the shop pick it up": record that this client took
    // the license, and which license it took. A narrow write, so a fetch never
    // races an approval for the rest of the record.
    if (license && offlineLicense) {
      await deps.licenses.recordDelivery(license.id, {
        at: asOf.toISOString(),
        fingerprint: licenseFingerprint(license),
        deviceId: request.headers.get('x-device-id') ?? null,
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        displayName: installed
          ? resolveTenantDisplayName({ companyName, license: installed.license }, asOf)
          : result.displayName,
        // Both inputs the client needs to resolve the name itself, so an offline
        // run reaches the same answer without asking the server again.
        companyName,
        license: license ? serializeLicense(license, asOf) : null,
        offlineLicense,
      },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
