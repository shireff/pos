import type { DeviceRepository, RefreshTokenRepository, TokenIssuer } from '../ports';

export interface RefreshTokenInput {
  refreshToken: string;
}

export interface RefreshTokenOutput {
  accessToken: string;
  refreshToken: string;
}

/** Thrown when the session's device has been revoked. */
export const REFRESH_DEVICE_REVOKED = 'Device has been revoked';

/** Thrown for a token that is unknown, already rotated, or already revoked. */
export const REFRESH_TOKEN_INVALID = 'Invalid or revoked refresh token';

export class RefreshToken {
  public constructor(
    private readonly refreshTokens: RefreshTokenRepository,
    private readonly tokenIssuer: TokenIssuer,
    /**
     * Optional so a session with no device binding still refreshes. When the
     * record names a device, that device's revocation state decides.
     */
    private readonly devices: DeviceRepository | null = null,
  ) {}

  public async execute(input: RefreshTokenInput): Promise<RefreshTokenOutput> {
    const hash = this.tokenIssuer.hashToken(input.refreshToken);
    const record = await this.refreshTokens.findByHash(hash);
    if (!record || record.revokedAt) {
      throw new Error(REFRESH_TOKEN_INVALID);
    }

    // The device check sits at the refresh boundary because that is the only
    // place a session can be extended. Access tokens already in the wild are
    // short-lived; this is where a revoked terminal actually stops working.
    if (record.deviceId && this.devices) {
      const device = await this.devices.findById(record.deviceId);
      if (!device || device.isRevoked) {
        // The session is ended either way. Leaving the token usable would let the
        // device retry, and would keep a stolen terminal's session alive.
        await this.refreshTokens.revoke(hash);
        throw new Error(REFRESH_DEVICE_REVOKED);
      }
    }

    // Rotation: the presented token is spent before the new one is issued, so a
    // replayed token finds nothing to refresh with.
    await this.refreshTokens.revoke(hash);

    const refreshToken = this.tokenIssuer.issueRefreshToken();
    await this.refreshTokens.save({
      tokenHash: this.tokenIssuer.hashToken(refreshToken),
      userId: record.userId,
      companyId: record.companyId,
      tenantSlug: record.tenantSlug,
      branchRoles: record.branchRoles,
      deviceId: record.deviceId,
      issuedAt: new Date().toISOString(),
      revokedAt: null,
    });

    const accessToken = this.tokenIssuer.issueAccessToken({
      userId: record.userId,
      companyId: record.companyId,
      tenantSlug: record.tenantSlug,
      branchRoles: record.branchRoles,
    });

    return { accessToken, refreshToken };
  }
}
