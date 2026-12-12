import type { User, Device } from '@packages/domain-identity';
import type { PasswordHasher, TokenIssuer, UserRepository, DeviceRepository } from '../ports';

/**
 * Offline PIN sign-in (Security.md §2.2, Implementation_Pipeline.md Step 0.4).
 *
 * A cashier on a till with no network signs in with a PIN and keeps selling. The
 * PIN is only ever compared against a hash on the user record; the PIN itself is
 * never stored, never logged and never leaves the request.
 *
 * The lockout is the part that has to survive the process. A counter kept in
 * memory would reset on every restart, and restarting the till is the cheapest
 * way to guess a four-digit PIN, so the count and the lock expiry live on the
 * user record and are written on every failure.
 */

/** Failed attempts before the lockout opens. */
export const OFFLINE_PIN_MAX_ATTEMPTS = 5;

/** How long the lockout lasts. */
export const OFFLINE_PIN_LOCKOUT_MINUTES = 15;

/** A PIN that did not match, or a user that cannot be signed in at all. */
export const PIN_INVALID = 'Invalid PIN';

/** The lockout window is open; the PIN was not even checked. */
export const PIN_LOCKED = 'Too many incorrect PIN attempts. Try again later.';

/** No PIN has been set for this user yet. */
export const PIN_NOT_SET = 'Offline PIN not set. Please login online first to configure your PIN.';

/** This device was never registered, or was revoked and must register again. */
export const PIN_DEVICE_NOT_REGISTERED =
  'Device not registered. Connect online to register this device before using offline PIN.';

export const PIN_INVALID_FORMAT = 'PIN must be 4 to 8 digits';

export interface OfflinePinLoginInput {
  companyId: string;
  /** The tenant the licensed device belongs to, resolved from the install's slug. */
  tenantSlug: string;
  userId: string;
  pin: string;
  deviceFingerprint: string;
  deviceType: 'desktop' | 'android';
  /**
   * Permission codes to put in the access token. The caller resolves them, the
   * same way the online login does, so an offline session carries the authority
   * its role actually has rather than an empty set.
   */
  branchRoles?: string[];
}

export interface OfflinePinLoginOutput {
  accessToken: string;
  refreshToken: string;
  user: User;
  device: Device;
  isOffline: true;
}

export class OfflinePinLogin {
  public constructor(
    private readonly users: UserRepository,
    private readonly devices: DeviceRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenIssuer: TokenIssuer,
    /** Injectable so a test can prove the lockout against a fixed clock. */
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  public async execute(input: OfflinePinLoginInput): Promise<OfflinePinLoginOutput> {
    const now = this.now();

    const user = await this.users.findById(input.userId, input.companyId);
    // A missing, deactivated or deleted user answers exactly like a wrong PIN:
    // offline the device holds the user list, so the answer must not tell a
    // caller which ids exist.
    if (!user || !user.isActive || user.isDeleted) {
      throw new Error(PIN_INVALID);
    }

    // Checked before the hash so a locked account costs no work and cannot be
    // probed for whether the PIN was right.
    if (user.isOfflinePinLocked(now)) {
      throw new Error(PIN_LOCKED);
    }

    if (!user.offlinePinHash) {
      throw new Error(PIN_NOT_SET);
    }

    const pinMatches = await this.passwordHasher.verify(input.pin, user.offlinePinHash);
    if (!pinMatches) {
      user.recordOfflinePinFailure(now, OFFLINE_PIN_MAX_ATTEMPTS, OFFLINE_PIN_LOCKOUT_MINUTES);
      // Persisted before the throw: the attempt has to count even though the
      // request fails, and it has to count after a restart.
      await this.users.save(user);
      throw new Error(user.isOfflinePinLocked(now) ? PIN_LOCKED : PIN_INVALID);
    }

    if (user.offlinePinFailedAttempts > 0 || user.offlinePinLockedUntil !== null) {
      user.clearOfflinePinFailures(now);
      await this.users.save(user);
    }

    const device = await this.devices.findByFingerprint(input.deviceFingerprint, input.companyId);
    if (!device || device.isRevoked) {
      // A revoked device is not found by fingerprint at all (the repository
      // hides it), so this covers both "never registered" and "revoked": either
      // way the answer is to connect once and register under valid credentials.
      throw new Error(PIN_DEVICE_NOT_REGISTERED);
    }

    device.updateLastSeen(now);
    await this.devices.save(device);

    const accessToken = this.tokenIssuer.issueAccessToken({
      userId: user.id,
      companyId: user.companyId,
      tenantSlug: input.tenantSlug,
      branchRoles: input.branchRoles ?? [],
    });

    return {
      accessToken,
      refreshToken: this.tokenIssuer.issueRefreshToken(),
      user,
      device,
      isOffline: true,
    };
  }
}

// ─── SetOfflinePin use case ───────────────────────────────────────────────────

export interface SetOfflinePinInput {
  companyId: string;
  userId: string;
  pin: string;
}

export interface SetOfflinePinOutput {
  updated: true;
}

export class SetOfflinePin {
  public constructor(
    private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  public async execute(input: SetOfflinePinInput): Promise<SetOfflinePinOutput> {
    if (!/^\d{4,8}$/.test(input.pin)) {
      throw new Error(PIN_INVALID_FORMAT);
    }

    const user = await this.users.findById(input.userId, input.companyId);
    if (!user || !user.isActive || user.isDeleted) {
      throw new Error('User not found or inactive');
    }

    const pinHash = await this.passwordHasher.hash(input.pin);
    user.setOfflinePinHash(pinHash);
    // Setting a new PIN also clears any lockout: the person who can set it is
    // already authenticated, and leaving the lock would strand the till.
    user.clearOfflinePinFailures();
    await this.users.save(user);

    return { updated: true };
  }
}
