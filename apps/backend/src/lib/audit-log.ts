import { NextRequest } from 'next/server';
import { AuditEntry, AuditLogger, type AuditActionCode } from '@packages/domain-audit';
import { MongoAuditEntryRepository } from '@packages/infrastructure-mongodb/repositories/audit-append-only.repository';
import { getAuthContext } from './auth';

/**
 * The single writer for the tenant audit trail (Security.md §5).
 *
 * Identity is never passed in by the caller: the acting user and company come
 * from the verified tenant token, so a command cannot attribute its own action
 * to someone else. Callers supply only what they alone know: the action code,
 * the entity, and the before/after snapshots.
 */
const repository = new MongoAuditEntryRepository();

const logger = new AuditLogger({
  record: async (entry: AuditEntry) => repository.append(entry),
  findByEntity: async (entityType: string, entityId: string, companyId: string) =>
    (await repository.findByEntity(entityType, entityId, companyId)) as unknown as AuditEntry[],
  findByActor: async (actorUserId: string, companyId: string, from: string, to: string) =>
    (await repository.findByActor(actorUserId, companyId, from, to)) as unknown as AuditEntry[],
});

/** A verified identity for events that happen before a session exists. */
export interface AuditIdentity {
  companyId: string;
  actorUserId: string;
  deviceId?: string;
}

export interface AuditEntryInput {
  actionCode: AuditActionCode;
  entityType: string;
  entityId: string;
  before?: object | null;
  after?: object | null;
}

/**
 * Appends one audit entry for the authenticated caller.
 *
 * `X-Device-Id` is recorded as sent when present. When it is absent the entry
 * says so explicitly ('unknown-device') rather than inventing an id, because a
 * wrong device id in an audit trail is worse than a missing one.
 */
export async function recordAuditEntry(
  request: NextRequest,
  input: AuditEntryInput,
): Promise<AuditEntry> {
  const ctx = getAuthContext(request);

  return recordAuditEntryFor(
    {
      companyId: ctx.companyId,
      actorUserId: ctx.userId,
      deviceId: request.headers.get('x-device-id') ?? undefined,
    },
    input,
  );
}

/**
 * Records an entry for an identity that has already been established without a
 * session — a successful login, a failed attempt, a refresh-token logout.
 *
 * The caller must pass an identity it verified itself. Nothing about the
 * credential that was presented is ever recorded: only who acted, what happened
 * and which device it happened from.
 */
export async function recordAuditEntryFor(
  identity: AuditIdentity,
  input: AuditEntryInput,
): Promise<AuditEntry> {
  return logger.log({
    companyId: identity.companyId,
    actorUserId: identity.actorUserId,
    actionCode: input.actionCode,
    entityType: input.entityType,
    entityId: input.entityId,
    before: input.before ?? undefined,
    after: input.after ?? undefined,
    deviceId: identity.deviceId ?? 'unknown-device',
  });
}
