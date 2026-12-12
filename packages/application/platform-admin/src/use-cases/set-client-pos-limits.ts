import { PlatformAdminAction, PlatformAdminGuard } from '@packages/domain-platform-admin';
import { PosLimits } from '@packages/shared-kernel';
import type { ClientRepository, PlatformAdminActionSink } from '../ports';
import { ClientNotFoundError, InvalidPosLimitsError } from '../errors';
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
 * The value is written onto the client's own record, so the tenant side reads
 * the same number the console shows — there is no second copy to drift. The
 * previous and new values are recorded with the acting administrator, because
 * a limit that changes silently is a limit nobody can explain later.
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

    const before = existing.posLimits;

    // A request that changes nothing is not a mutation, so it writes no audit
    // entry. Reporting "unchanged" is more useful than a row saying nothing.
    if (before && before.equals(limits)) {
      return { client: toClientView(existing), changed: false, before: before.toJSON() };
    }

    await this.clients.savePosLimits(input.companyId, limits, input.adminId);

    await this.recordAction(
      PlatformAdminAction.record({
        platformAdminId: input.adminId,
        targetCompanyId: input.companyId,
        actionCode: 'pos_limits_changed',
        reason: input.reason,
        beforeJson: JSON.stringify(before ? before.toJSON() : null),
        afterJson: JSON.stringify(limits.toJSON()),
      }),
    );

    const updated = await this.clients.find(input.companyId);
    if (!updated) throw new ClientNotFoundError(input.companyId);

    return {
      client: toClientView(updated),
      changed: true,
      before: before ? before.toJSON() : null,
    };
  }
}
