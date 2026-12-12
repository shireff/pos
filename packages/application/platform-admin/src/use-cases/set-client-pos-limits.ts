import { PlatformAdminAction, PlatformAdminGuard } from '@packages/domain-platform-admin';
import { PosLimits } from '@packages/shared-kernel';
import type { ClientRepository, PlatformAdminActionSink } from '../ports';
import { ClientNotFoundError, ClientWithoutLicenseError, InvalidPosLimitsError } from '../errors';
import { toClientView, type ClientView } from '../views';

export interface SetClientPosLimitsInput {
  adminId: string;
  companyId: string;
  allowedPosTerminals: number;
  allowMultiplePos: boolean;
  /** Mandatory, stored verbatim (BR-XCT-003). */
  reason: string;
}

export interface SetClientPosLimitsOutput {
  client: ClientView;
  changed: boolean;
  before: { allowedPosTerminals: number; allowMultiplePos: boolean } | null;
}

/**
 * Sets how many points of sale a client may run.
 *
 * The number lives on the client's licence (`pointsOfSaleLimit` /
 * `allowMultiplePos`), which is also what `POST /api/devices/register`
 * enforces. Writing it anywhere else would create a second answer to the same
 * question, and the console would eventually show a limit the tenant is not
 * held to.
 *
 * The licence domain owns the rules: it refuses a limit below one, refuses
 * changes to a revoked licence, and records `license_terms_updated` against the
 * acting admin. This use case adds the cross-tenant audit entry so the panel's
 * own trail names the client as well.
 */
export class SetClientPosLimits {
  public constructor(
    private readonly clients: ClientRepository,
    private readonly recordAction: PlatformAdminActionSink,
  ) {}

  public async execute(input: SetClientPosLimitsInput): Promise<SetClientPosLimitsOutput> {
    const reasonCheck = PlatformAdminGuard.validateReason(input.reason);
    if (reasonCheck.isFail()) {
      throw new InvalidPosLimitsError(reasonCheck.getError());
    }

    let limits: PosLimits;
    try {
      limits = PosLimits.create({
        allowedPosTerminals: input.allowedPosTerminals,
        allowMultiplePos: input.allowMultiplePos,
      });
    } catch (error) {
      throw new InvalidPosLimitsError((error as Error).message);
    }

    const existing = await this.clients.find(input.companyId);
    if (!existing) throw new ClientNotFoundError(input.companyId);
    if (!existing.posLimits) throw new ClientWithoutLicenseError(input.companyId);

    const before = existing.posLimits;

    // A request that changes nothing is not a mutation, so it writes no audit
    // entry. Reporting "unchanged" is more useful than a row saying nothing.
    if (before.equals(limits)) {
      return { client: toClientView(existing), changed: false, before: before.toJSON() };
    }

    await this.clients.updatePosLimits(input.companyId, limits, input.adminId, input.reason);

    await this.recordAction(
      PlatformAdminAction.record({
        platformAdminId: input.adminId,
        targetCompanyId: input.companyId,
        actionCode: 'pos_limits_changed',
        reason: input.reason,
        beforeJson: JSON.stringify(before.toJSON()),
        afterJson: JSON.stringify(limits.toJSON()),
      }),
    );

    const updated = await this.clients.find(input.companyId);
    if (!updated) throw new ClientNotFoundError(input.companyId);

    return {
      client: toClientView(updated),
      changed: true,
      before: before.toJSON(),
    };
  }
}
