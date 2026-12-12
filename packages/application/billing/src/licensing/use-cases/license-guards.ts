import {
  evaluatePosRegistration,
  evaluateSellAccess,
  LicenseError,
  type License,
} from '@packages/domain-billing';
import type { LicenseClock, LicenseRepository, PosTerminalRegistry } from '../ports';
import { systemLicenseClock } from '../ports';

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
    private readonly licenses: LicenseRepository,
    private readonly clock: LicenseClock = systemLicenseClock,
  ) {}

  public async assertCanSell(companyId: string): Promise<void> {
    const now = this.clock.now();
    const license = await this.licenses.findActiveByCompany(companyId);
    const decision = evaluateSellAccess(license, now);
    if (!decision.allowed) throw LicenseError.notActive(decision.status);
  }
}
