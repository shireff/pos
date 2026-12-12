import type { LicenseAuditEntry, LicenseAuditTrail } from '@packages/application-billing';
import type { PlatformAdminActionCode } from '@packages/domain-platform-admin';
import { platformAdminActionRecorder } from './platform-admin-audit';

/**
 * License commands are platform commands, so they land in the same append-only
 * cross-tenant trail as every other master-panel action: who, which company,
 * why, and the before/after of the record (Security.md §11.4).
 */
const ACTION_CODES: Record<LicenseAuditEntry['action'], PlatformAdminActionCode> = {
  license_requested: 'license_requested',
  license_issued: 'license_issued',
  license_approved: 'license_approved',
  license_suspended: 'license_suspended',
  license_revoked: 'license_revoked',
  license_terms_updated: 'license_terms_updated',
};

export const licenseAuditTrail: LicenseAuditTrail = {
  record: async (entry: LicenseAuditEntry) => {
    await platformAdminActionRecorder.record({
      platformAdminId: entry.actorId,
      targetCompanyId: entry.companyId,
      actionCode: ACTION_CODES[entry.action],
      reason: entry.reason,
      before: entry.before,
      after: entry.after,
    });
  },
};
