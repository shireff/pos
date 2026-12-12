import { NextRequest, NextResponse } from 'next/server';
import { RevokeDevice } from '@packages/application-identity';
import { MongoDeviceRepository } from '../../../../../lib/device-repository';
import { revokeRefreshTokensForDevice } from '../../../../../lib/refresh-tokens';
import { getCompanyId } from '../../../../../lib/auth';
import { assertSyncPermission } from '../../../../../lib/sync-permissions';
import { NotFoundError, handleApiError } from '../../../../../lib/errors';
import { recordAuditEntry } from '../../../../../lib/audit-log';

/**
 * POST /api/devices/:id/revoke — revokes a device (Security.md §6.1).
 *
 * A revoked device keeps working offline with its last-synced data, but can no
 * longer push or pull sync until it is registered again under valid credentials.
 * That is the deliberate trade-off in §6.1: revocation blocks sync, not the
 * shop's ability to trade.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertSyncPermission(request, 'sync.device.revoke');

    const { id } = await context.params;
    const companyId = getCompanyId(request);
    const repo = new MongoDeviceRepository();

    // Company scope is checked before anything is changed. A device belonging to
    // another company answers 404, not 403, so this route does not confirm that
    // someone else's device id exists.
    const existing = await repo.findById(id);
    if (!existing || existing.companyId !== companyId) {
      throw new NotFoundError('device', id);
    }

    if (existing.isRevoked) {
      // Revoking twice is not an error and must not write a second entry.
      return NextResponse.json({
        success: true,
        data: { device: { id: existing.id, isRevoked: true }, alreadyRevoked: true },
      });
    }

    const result = await new RevokeDevice(repo).execute({ deviceId: id });

    // A revoked device that keeps a live refresh token is not revoked: the next
    // refresh would hand it a fresh access token. The sessions opened on this
    // device end here, and the refresh path refuses the device as well, so a
    // session created between these two steps still cannot renew.
    const sessionsEnded = await revokeRefreshTokensForDevice(result.device.id);

    await recordAuditEntry(request, {
      actionCode: 'device.revoked',
      entityType: 'device',
      entityId: result.device.id,
      before: { isRevoked: false, deviceType: existing.deviceType },
      after: { isRevoked: true, sessionsEnded },
    });

    return NextResponse.json({
      success: true,
      data: {
        device: { id: result.device.id, isRevoked: result.device.isRevoked },
        sessionsEnded,
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
