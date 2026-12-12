import {
  evaluateCompanySellAccess,
  evaluatePosRegistration,
  LicenseError,
  type CompanySellAccess,
  type License,
} from '@packages/domain-billing';
import type { LicenseClock, LicenseRepository, PosTerminalRegistry, TrialReader } from '../ports';
import { systemLicenseClock } from '../ports';

/**
 * May this company sell today?
 *
 * The one place that answers it. A signed licence in force allows it; so does a
 * live trial; nothing else does. The sale path, the terminal gate and the master
 * panel all ask here, so a shop cannot be tradeable on one surface and not another.
 */
export class SellAccess {
  public constructor(
    private readonly licenses: LicenseRepository,
    private readonly trials: TrialReader,
    private readonly clock: LicenseClock = systemLicenseClock,
  ) {}

  public async resolve(companyId: string): Promise<CompanySellAccess> {
    const now = this.clock.now();
    const [license, trial] = await Promise.all([
      this.licenses.findActiveByCompany(companyId),
      this.trials.findLiveTrial(companyId, now),
    ]);
    return evaluateCompanySellAccess({ license, trial }, now);
  }
}

/**
 * The enforcement point where a POS terminal registers.
 *
 * Over the limit, or a second terminal on a license that forbids one, is a
 * refusal with a stable code. The check runs before the device row is written,
 * so a refused terminal leaves no trace of a registration behind.
 */
export class PosRegistrationGuard {
  public constructor(
    private readonly licenses: LicenseRepository,
    private readonly terminals: PosTerminalRegistry,
    private readonly clock: LicenseClock = systemLicenseClock,
  ) {}

  public async assertCanRegister(companyId: string, deviceFingerprint: string): Promise<License | null> {
    const now = this.clock.now();
    const [active, all] = await Promise.all([
      this.licenses.findActiveByCompany(companyId),
      this.licenses.findByCompany(companyId),
    ]);
    // The governing license: the one in force, else the newest one the company
    // has (a pending request already carries its limits).
    const license = active ?? all[0] ?? null;

    // A company with no license registers freely: registering a terminal sells
    // nothing, and a shop that cannot register cannot ask for a license either.
    // The limit below still applies to whatever license it does have.
    const [activePosTerminals, isExistingTerminal] = await Promise.all([
      this.terminals.countActiveTerminals(companyId),
      this.terminals.hasTerminal(companyId, deviceFingerprint),
    ]);

    const decision = evaluatePosRegistration({
      license,
      activePosTerminals,
      isExistingTerminal,
      asOf: now,
    });

    if (decision.allowed) return license;

    if (decision.code === 'LICENSE_MULTIPLE_POS_NOT_ALLOWED') {
      throw LicenseError.multiplePosNotAllowed();
    }
    if (decision.code === 'LICENSE_POS_LIMIT_EXCEEDED') {
      throw LicenseError.posLimitExceeded(license?.pointsOfSaleLimit ?? 1);
    }
    throw LicenseError.notActive(decision.status);
  }
}

/**
 * The selling gate. A pending, suspended, expired or revoked license refuses the
 * sale; only an active license lets it through.
 */
export class SaleLicenseGuard {
  public constructor(
    private readonly access: SellAccess,
    private readonly clock: LicenseClock = systemLicenseClock,
  ) {}

  public async assertCanSell(companyId: string): Promise<CompanySellAccess> {
    const decision = await this.access.resolve(companyId);
    if (!decision.allowed) throw LicenseError.notActive(decision.status);
    return decision;
  }
}
