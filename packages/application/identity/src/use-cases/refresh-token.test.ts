/**
 * Phase 20 — a revoked device cannot extend its session (docs/Security.md §6.1).
 *
 * Revocation is worth nothing if the terminal keeps trading on a session it
 * already holds. Access tokens expire in fifteen minutes, so the refresh boundary
 * is where "revoked" has to mean "stops now" rather than "stops eventually".
 */
import { describe, expect, it } from 'vitest';
import { Device } from '@packages/domain-identity';
import {
  REFRESH_DEVICE_REVOKED,
  REFRESH_TOKEN_INVALID,
  RefreshToken,
} from './refresh-token';
import type { RefreshTokenRecord, RefreshTokenRepository, TokenIssuer } from '../ports';

class FakeRefreshTokens implements RefreshTokenRepository {
  public readonly records = new Map<string, RefreshTokenRecord>();
  public readonly revoked: string[] = [];

  public async findByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    return this.records.get(tokenHash) ?? null;
  }

  public async save(record: RefreshTokenRecord): Promise<void> {
    this.records.set(record.tokenHash, record);
  }

  public async revoke(tokenHash: string): Promise<void> {
    const record = this.records.get(tokenHash);
    if (record) record.revokedAt = new Date().toISOString();
    this.revoked.push(tokenHash);
  }
}

class FakeDevices {
  public readonly byId = new Map<string, Device>();

  public async findById(id: string): Promise<Device | null> {
    return this.byId.get(id) ?? null;
  }

  public async findByFingerprint(): Promise<Device | null> {
    return null;
  }

  public async findByCompany(): Promise<Device[]> {
    return [];
  }

  public async save(): Promise<void> {}
}

class FakeTokenIssuer implements TokenIssuer {
  public issued = 0;

  public issueAccessToken(payload: {
    userId: string;
    companyId: string;
    branchRoles: string[];
  }): string {
    return `access:${payload.userId}:${payload.companyId}:${payload.branchRoles.join('|')}`;
  }

  public issueRefreshToken(): string {
    this.issued += 1;
    return `refresh-${this.issued}`;
  }

  public hashToken(token: string): string {
    return `hash:${token}`;
  }

  public verifyAccessToken(): { userId: string; companyId: string; branchRoles: string[] } | null {
    return null;
  }
}

function device(id: string, isRevoked: boolean): Device {
  return Device.reconstitute({
    id,
    companyId: 'company-1',
    deviceType: 'android',
    deviceFingerprint: `fp-${id}`,
    registeredAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    isRevoked,
  });
}

function setup(deviceId: string | null) {
  const refreshTokens = new FakeRefreshTokens();
  const devices = new FakeDevices();
  const issuer = new FakeTokenIssuer();

  refreshTokens.records.set('hash:live-token', {
    tokenHash: 'hash:live-token',
    userId: 'user-1',
    companyId: 'company-1',
    branchRoles: ['sales.view'],
    deviceId,
    issuedAt: '2026-01-01T00:00:00.000Z',
    revokedAt: null,
  });

  return { refreshTokens, devices, issuer, useCase: new RefreshToken(refreshTokens, issuer, devices) };
}

describe('RefreshToken', () => {
  it('rotates the token for a live device and keeps the session on that device', async () => {
    const { refreshTokens, devices, issuer, useCase } = setup('device-1');
    devices.byId.set('device-1', device('device-1', false));

    const result = await useCase.execute({ refreshToken: 'live-token' });

    expect(result.accessToken).toBe('access:user-1:company-1:sales.view');
    expect(result.refreshToken).toBe('refresh-1');
    // The presented token is spent, and the new one belongs to the same device.
    expect(refreshTokens.records.get('hash:live-token')?.revokedAt).not.toBeNull();
    expect(refreshTokens.records.get('hash:refresh-1')).toMatchObject({
      deviceId: 'device-1',
      userId: 'user-1',
      branchRoles: ['sales.view'],
      revokedAt: null,
    });
    expect(issuer.issued).toBe(1);
  });

  it('refuses a revoked device and ends the session', async () => {
    const { refreshTokens, devices, issuer, useCase } = setup('device-1');
    devices.byId.set('device-1', device('device-1', true));

    await expect(useCase.execute({ refreshToken: 'live-token' })).rejects.toThrow(
      REFRESH_DEVICE_REVOKED,
    );

    expect(refreshTokens.records.get('hash:live-token')?.revokedAt).not.toBeNull();
    // No new session was minted for the revoked device.
    expect(issuer.issued).toBe(0);
    expect(refreshTokens.records.has('hash:refresh-1')).toBe(false);
  });

  it('refuses a session whose device no longer exists', async () => {
    const { refreshTokens, useCase } = setup('device-gone');

    await expect(useCase.execute({ refreshToken: 'live-token' })).rejects.toThrow(
      REFRESH_DEVICE_REVOKED,
    );
    expect(refreshTokens.records.get('hash:live-token')?.revokedAt).not.toBeNull();
  });

  it('still refreshes a session with no device binding', async () => {
    const { devices, useCase } = setup(null);
    devices.byId.set('device-1', device('device-1', true));

    const result = await useCase.execute({ refreshToken: 'live-token' });

    expect(result.refreshToken).toBe('refresh-1');
  });

  it('refuses an unknown token', async () => {
    const { useCase } = setup('device-1');

    await expect(useCase.execute({ refreshToken: 'never-issued' })).rejects.toThrow(
      REFRESH_TOKEN_INVALID,
    );
  });

  it('refuses a token that was already rotated', async () => {
    const { devices, useCase } = setup('device-1');
    devices.byId.set('device-1', device('device-1', false));

    await useCase.execute({ refreshToken: 'live-token' });

    await expect(useCase.execute({ refreshToken: 'live-token' })).rejects.toThrow(
      REFRESH_TOKEN_INVALID,
    );
  });
});
