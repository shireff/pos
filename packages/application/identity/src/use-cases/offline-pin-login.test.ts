/**
 * Phase 20 — offline PIN sign-in and the lockout that has to outlive the process
 * (docs/Security.md §2.2, State_Machines.md §7 `locked_out`).
 *
 * The lockout test is the one that matters. A counter held in the use case would
 * pass a naive test and fail in the shop, because restarting the till is the
 * cheapest way to guess a four-digit PIN. Every "restart" below builds a new use
 * case with the same store, so only state that was written down survives.
 */
import { describe, expect, it } from 'vitest';
import { User, Device } from '@packages/domain-identity';
import {
  OFFLINE_PIN_LOCKOUT_MINUTES,
  OFFLINE_PIN_MAX_ATTEMPTS,
  OfflinePinLogin,
  PIN_DEVICE_NOT_REGISTERED,
  PIN_INVALID,
  PIN_LOCKED,
  PIN_NOT_SET,
  SetOfflinePin,
  PIN_INVALID_FORMAT,
} from './offline-pin-login';
import type { PasswordHasher, TokenIssuer, UserRepository } from '../ports';

const START = Date.parse('2026-03-01T09:00:00.000Z');
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();

class SharedUserRepository implements UserRepository {
  public readonly users = new Map<string, User>();

  public async findById(id: string, companyId: string): Promise<User | null> {
    const user = this.users.get(id);
    return user && user.companyId === companyId ? user : null;
  }

  public async findByEmail(): Promise<User | null> {
    return null;
  }

  public async findByPhone(): Promise<User | null> {
    return null;
  }

  public async findAll(): Promise<User[]> {
    return [...this.users.values()];
  }

  public async save(user: User): Promise<void> {
    this.users.set(user.id, user);
  }
}

class SharedDeviceRepository {
  public readonly devices = new Map<string, Device>();

  public async findById(id: string): Promise<Device | null> {
    return this.devices.get(id) ?? null;
  }

  public async findByFingerprint(fingerprint: string, companyId: string): Promise<Device | null> {
    return (
      [...this.devices.values()].find(
        (device) =>
          device.deviceFingerprint === fingerprint &&
          device.companyId === companyId &&
          !device.isRevoked,
      ) ?? null
    );
  }

  public async findByCompany(): Promise<Device[]> {
    return [...this.devices.values()];
  }

  public async save(device: Device): Promise<void> {
    this.devices.set(device.id, device);
  }
}

/** Same shape as the real scrypt hasher: the stored value is never the PIN. */
class FakeHasher implements PasswordHasher {
  public async hash(plaintext: string): Promise<string> {
    return `hashed:${plaintext}`;
  }

  public async verify(plaintext: string, hash: string): Promise<boolean> {
    return hash === `hashed:${plaintext}`;
  }
}

class FakeTokenIssuer implements TokenIssuer {
  public refreshIssued = 0;

  public issueAccessToken(payload: {
    userId: string;
    companyId: string;
    branchRoles: string[];
  }): string {
    return `access:${payload.userId}:${payload.branchRoles.join('|')}`;
  }

  public issueRefreshToken(): string {
    this.refreshIssued += 1;
    return `refresh-${this.refreshIssued}`;
  }

  public hashToken(token: string): string {
    return `hash:${token}`;
  }

  public verifyAccessToken(): { userId: string; companyId: string; branchRoles: string[] } | null {
    return null;
  }
}

function user(overrides: Partial<Parameters<typeof User.reconstitute>[0]> = {}): User {
  return User.reconstitute({
    id: 'user-1',
    companyId: 'company-1',
    name: 'Cashier',
    phone: '0100',
    email: 'cashier@example.test',
    passwordHash: 'hashed:password',
    offlinePinHash: 'hashed:1234',
    isActive: true,
    defaultBranchId: null,
    isDeleted: false,
    createdAt: at(0),
    updatedAt: at(0),
    ...overrides,
  });
}

function device(isRevoked = false): Device {
  return Device.reconstitute({
    id: 'device-1',
    companyId: 'company-1',
    deviceType: 'android',
    deviceFingerprint: 'fp-1',
    registeredAt: at(0),
    lastSeenAt: at(0),
    isRevoked,
  });
}

function harness(clockMinutes = () => 0) {
  const users = new SharedUserRepository();
  const devices = new SharedDeviceRepository();
  const hasher = new FakeHasher();
  const issuer = new FakeTokenIssuer();

  /** A fresh use case, as if the till had just been restarted. */
  const build = () =>
    new OfflinePinLogin(users, devices, hasher, issuer, () => at(clockMinutes()));

  return { users, devices, hasher, issuer, build };
}

const input = (pin: string) => ({
  companyId: 'company-1',
  userId: 'user-1',
  pin,
  deviceFingerprint: 'fp-1',
  deviceType: 'android' as const,
  branchRoles: ['sales.create'],
});

describe('OfflinePinLogin', () => {
  it('signs in with the PIN and issues a token carrying the user permissions', async () => {
    const { users, devices, build } = harness();
    users.users.set('user-1', user());
    devices.devices.set('device-1', device());

    const result = await build().execute(input('1234'));

    expect(result.accessToken).toBe('access:user-1:sales.create');
    expect(result.refreshToken).toBe('refresh-1');
    expect(result.isOffline).toBe(true);
    expect(result.device.id).toBe('device-1');
  });

  it('refuses a wrong PIN and counts the attempt on the record', async () => {
    const { users, devices, build } = harness();
    users.users.set('user-1', user());
    devices.devices.set('device-1', device());

    await expect(build().execute(input('9999'))).rejects.toThrow(PIN_INVALID);

    // Written down, not held in the process that just answered.
    expect(users.users.get('user-1')?.offlinePinFailedAttempts).toBe(1);
  });

  it('locks the account after the threshold, and the lock survives a restart', async () => {
    const { users, devices, build } = harness();
    users.users.set('user-1', user());
    devices.devices.set('device-1', device());

    for (let attempt = 1; attempt < OFFLINE_PIN_MAX_ATTEMPTS; attempt += 1) {
      await expect(build().execute(input('9999'))).rejects.toThrow(PIN_INVALID);
    }

    // The threshold attempt opens the lock.
    await expect(build().execute(input('9999'))).rejects.toThrow(PIN_LOCKED);

    const lockedUser = users.users.get('user-1');
    expect(lockedUser?.offlinePinLockedUntil).not.toBeNull();

    // Restart: a new use case, the same store. The correct PIN is still refused
    // because the lock was written to the record, not remembered in the process.
    await expect(build().execute(input('1234'))).rejects.toThrow(PIN_LOCKED);
    expect(users.users.get('user-1')?.offlinePinFailedAttempts).toBe(0);
  });

  it('lets the user back in once the lockout window has passed', async () => {
    let clock = 0;
    const { users, devices, build } = harness(() => clock);
    users.users.set('user-1', user());
    devices.devices.set('device-1', device());

    for (let attempt = 0; attempt < OFFLINE_PIN_MAX_ATTEMPTS; attempt += 1) {
      await build().execute(input('9999')).catch(() => undefined);
    }
    await expect(build().execute(input('1234'))).rejects.toThrow(PIN_LOCKED);

    clock = OFFLINE_PIN_LOCKOUT_MINUTES + 1;

    const result = await build().execute(input('1234'));
    expect(result.isOffline).toBe(true);
    expect(users.users.get('user-1')?.offlinePinLockedUntil).toBeNull();
  });

  it('clears the failure count after a successful sign-in', async () => {
    const { users, devices, build } = harness();
    users.users.set('user-1', user());
    devices.devices.set('device-1', device());

    await build().execute(input('9999')).catch(() => undefined);
    expect(users.users.get('user-1')?.offlinePinFailedAttempts).toBe(1);

    await build().execute(input('1234'));
    expect(users.users.get('user-1')?.offlinePinFailedAttempts).toBe(0);
  });

  it('refuses a user with no PIN, saying so rather than pretending the PIN was wrong', async () => {
    const { users, devices, build } = harness();
    users.users.set('user-1', user({ offlinePinHash: null }));
    devices.devices.set('device-1', device());

    await expect(build().execute(input('1234'))).rejects.toThrow(PIN_NOT_SET);
  });

  it('refuses an unknown user with the same answer as a wrong PIN', async () => {
    const { devices, build } = harness();
    devices.devices.set('device-1', device());

    await expect(build().execute(input('1234'))).rejects.toThrow(PIN_INVALID);
  });

  it('refuses a device that is not registered', async () => {
    const { users, build } = harness();
    users.users.set('user-1', user());

    await expect(build().execute(input('1234'))).rejects.toThrow(PIN_DEVICE_NOT_REGISTERED);
  });

  it('refuses a revoked device', async () => {
    const { users, devices, build } = harness();
    users.users.set('user-1', user());
    devices.devices.set('device-1', device(true));

    await expect(build().execute(input('1234'))).rejects.toThrow(PIN_DEVICE_NOT_REGISTERED);
  });
});

describe('SetOfflinePin', () => {
  it('stores a hash, never the PIN, and clears any lockout', async () => {
    const { users, hasher } = harness();
    users.users.set(
      'user-1',
      user({ offlinePinFailedAttempts: 4, offlinePinLockedUntil: at(30) }),
    );

    await new SetOfflinePin(users, hasher).execute({
      companyId: 'company-1',
      userId: 'user-1',
      pin: '4321',
    });

    const stored = users.users.get('user-1');
    expect(stored?.offlinePinHash).toBe('hashed:4321');
    expect(stored?.offlinePinHash).not.toBe('4321');
    expect(stored?.offlinePinLockedUntil).toBeNull();
    expect(stored?.offlinePinFailedAttempts).toBe(0);
  });

  it('rejects a PIN that is not 4 to 8 digits', async () => {
    const { users, hasher } = harness();
    users.users.set('user-1', user());

    await expect(
      new SetOfflinePin(users, hasher).execute({ companyId: 'company-1', userId: 'user-1', pin: '12' }),
    ).rejects.toThrow(PIN_INVALID_FORMAT);
  });
});
