import { getMongoDb } from '../src/mongo-connection';

/**
 * Append-only repositories for the two audit collections.
 *
 * `audit_entries` (Security.md §5) and `platform_admin_actions` (§11.4) are
 * append-only and immutable: an entry may be added, never rewritten or
 * removed. MongoDB has no trigger to express that, so the guarantee is enforced
 * at this repository boundary, exactly as `stock_movement_events`,
 * `credit_ledger_entries`, `supplier_ledger_entries` and `loyalty_events`
 * already do. No other module may hold a handle on these collections.
 */

export interface AuditEntryDocument {
  id: string;
  companyId: string;
  actorUserId: string;
  actionCode: string;
  entityType: string;
  entityId: string;
  beforeJson: string | null;
  afterJson: string | null;
  occurredAt: string;
  deviceId: string;
}

export interface PlatformAdminActionDocument {
  id: string;
  platformAdminId: string;
  targetCompanyId: string;
  actionCode: string;
  reason: string;
  beforeJson: string | null;
  afterJson: string | null;
  occurredAt: string;
}

interface AuditEntryRow extends Record<string, unknown> {
  _id: string;
}

interface PlatformAdminActionRow extends Record<string, unknown> {
  _id: string;
}

const AUDIT_COLLECTION = 'audit_entries';
const PLATFORM_ADMIN_ACTION_COLLECTION = 'platform_admin_actions';

export class MongoAuditEntryRepository {
  /** Appends one entry. The only write this collection accepts. */
  public async append(entry: AuditEntryDocument): Promise<void> {
    const db = await getMongoDb();
    const row: AuditEntryRow = {
      _id: entry.id,
      company_id: entry.companyId,
      actor_user_id: entry.actorUserId,
      action_code: entry.actionCode,
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      before_json: entry.beforeJson,
      after_json: entry.afterJson,
      occurred_at: new Date(entry.occurredAt),
      device_id: entry.deviceId,
    };
    await db.collection<AuditEntryRow>(AUDIT_COLLECTION).insertOne(row);
  }

  public async findByEntity(
    entityType: string,
    entityId: string,
    companyId: string,
  ): Promise<AuditEntryDocument[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection(AUDIT_COLLECTION)
      .find({ company_id: companyId, entity_type: entityType, entity_id: entityId })
      .sort({ occurred_at: 1 })
      .toArray();
    return docs.map((doc) => this.toEntry(doc));
  }

  public async findByActor(
    actorUserId: string,
    companyId: string,
    from: string,
    to: string,
  ): Promise<AuditEntryDocument[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection(AUDIT_COLLECTION)
      .find({
        company_id: companyId,
        actor_user_id: actorUserId,
        occurred_at: { $gte: new Date(from), $lte: new Date(to) },
      })
      .sort({ occurred_at: 1 })
      .toArray();
    return docs.map((doc) => this.toEntry(doc));
  }

  /** Rejected: an audit entry is a fact about the past and never changes. */
  public async update(_id: string, _patch: Record<string, unknown>): Promise<void> {
    throw new Error('audit_entries is append-only: UPDATE is not permitted');
  }

  /** Rejected: removing an audit entry would erase the record of what happened. */
  public async delete(_id: string): Promise<void> {
    throw new Error('audit_entries is append-only: DELETE is not permitted');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toEntry(doc: any): AuditEntryDocument {
    return {
      id: String(doc._id),
      companyId: String(doc.company_id),
      actorUserId: String(doc.actor_user_id),
      actionCode: String(doc.action_code),
      entityType: String(doc.entity_type),
      entityId: String(doc.entity_id),
      beforeJson: doc.before_json ?? null,
      afterJson: doc.after_json ?? null,
      occurredAt: doc.occurred_at instanceof Date ? doc.occurred_at.toISOString() : String(doc.occurred_at),
      deviceId: String(doc.device_id ?? ''),
    };
  }
}

export class MongoPlatformAdminActionRepository {
  /** Appends one action. The only write this collection accepts. */
  public async append(action: PlatformAdminActionDocument): Promise<void> {
    if (!action.reason || action.reason.trim().length === 0) {
      throw new Error('platform_admin_actions: reason is mandatory (BR-XCT-003)');
    }

    const db = await getMongoDb();
    const row: PlatformAdminActionRow = {
      _id: action.id,
      admin_id: action.platformAdminId,
      target_company_id: action.targetCompanyId,
      action: action.actionCode,
      reason: action.reason,
      before_json: action.beforeJson,
      after_json: action.afterJson,
      created_at: new Date(action.occurredAt),
    };
    await db.collection<PlatformAdminActionRow>(PLATFORM_ADMIN_ACTION_COLLECTION).insertOne(row);
  }

  public async findByCompany(companyId: string): Promise<PlatformAdminActionDocument[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection(PLATFORM_ADMIN_ACTION_COLLECTION)
      .find({ target_company_id: companyId })
      .sort({ created_at: 1 })
      .toArray();
    return docs.map((doc) => this.toAction(doc));
  }

  public async findByAdmin(adminId: string): Promise<PlatformAdminActionDocument[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection(PLATFORM_ADMIN_ACTION_COLLECTION)
      .find({ admin_id: adminId })
      .sort({ created_at: 1 })
      .toArray();
    return docs.map((doc) => this.toAction(doc));
  }

  /** Rejected: the cross-tenant audit trail must survive any later edit. */
  public async update(_id: string, _patch: Record<string, unknown>): Promise<void> {
    throw new Error('platform_admin_actions is append-only: UPDATE is not permitted');
  }

  /** Rejected: the cross-tenant audit trail must survive any later deletion. */
  public async delete(_id: string): Promise<void> {
    throw new Error('platform_admin_actions is append-only: DELETE is not permitted');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toAction(doc: any): PlatformAdminActionDocument {
    return {
      id: String(doc._id),
      platformAdminId: String(doc.admin_id),
      targetCompanyId: String(doc.target_company_id ?? ''),
      actionCode: String(doc.action),
      reason: String(doc.reason),
      beforeJson: doc.before_json ?? null,
      afterJson: doc.after_json ?? null,
      occurredAt:
        doc.created_at instanceof Date ? doc.created_at.toISOString() : String(doc.created_at),
    };
  }
}
