import { getMongoDb } from './cloud-db';
import type { RefreshTokenRecord, RefreshTokenRepository } from '@packages/application-identity';

/**
 * Refresh tokens live in `refresh_tokens`, keyed by the SHA-256 of the token.
 *
 * The token itself is never stored: a leaked database would otherwise hand out
 * live sessions. Lookup is by hash, so a stored row is useless without the token
 * the client holds.
 */
interface RefreshTokenDoc {
  _id: string;
  token_hash: string;
  user_id: string;
  company_id: string;
  tenant_slug: string;
  branch_roles: string[];
  device_id: string | null;
  issued_at: Date;
  revoked_at: Date | null;
}

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function toRecord(doc: RefreshTokenDoc): RefreshTokenRecord {
  return {
    tokenHash: doc.token_hash,
    userId: doc.user_id,
    companyId: doc.company_id,
    tenantSlug: doc.tenant_slug,
    branchRoles: Array.isArray(doc.branch_roles) ? doc.branch_roles : [],
    deviceId: doc.device_id ?? null,
    issuedAt: toIso(doc.issued_at),
    revokedAt: doc.revoked_at ? toIso(doc.revoked_at) : null,
  };
}

export class MongoRefreshTokenRepository implements RefreshTokenRepository {
  public async findByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<RefreshTokenDoc>('refresh_tokens')
      .findOne({ token_hash: tokenHash });
    return doc ? toRecord(doc) : null;
  }

  public async save(record: RefreshTokenRecord): Promise<void> {
    const db = await getMongoDb();
    await db.collection<RefreshTokenDoc>('refresh_tokens').updateOne(
      { token_hash: record.tokenHash },
      {
        $set: {
          token_hash: record.tokenHash,
          user_id: record.userId,
          company_id: record.companyId,
          tenant_slug: record.tenantSlug,
          branch_roles: record.branchRoles,
          device_id: record.deviceId,
          issued_at: new Date(record.issuedAt),
          revoked_at: record.revokedAt ? new Date(record.revokedAt) : null,
        },
        $setOnInsert: { _id: record.tokenHash },
      },
      { upsert: true },
    );
  }

  public async revoke(tokenHash: string): Promise<void> {
    const db = await getMongoDb();
    await db
      .collection<RefreshTokenDoc>('refresh_tokens')
      .updateOne({ token_hash: tokenHash }, { $set: { revoked_at: new Date() } });
  }
}

/**
 * Ends every live session opened on a device.
 *
 * Called when a device is revoked: revoking the terminal and leaving its refresh
 * token alive would let it open a new access token on the next refresh, which is
 * the one thing revocation exists to prevent.
 */
export async function revokeRefreshTokensForDevice(deviceId: string): Promise<number> {
  const db = await getMongoDb();
  const result = await db
    .collection<RefreshTokenDoc>('refresh_tokens')
    .updateMany(
      { device_id: deviceId, revoked_at: null },
      { $set: { revoked_at: new Date() } },
    );
  return result.modifiedCount ?? 0;
}
