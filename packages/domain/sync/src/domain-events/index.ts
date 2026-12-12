import { DomainEventBase } from '@packages/shared-kernel';
import { SyncTransportType } from '../value-objects';
import type { FieldLevelSyncEvent, FieldLevelSyncTarget } from '../value-objects';

export class SyncBatchPushed extends DomainEventBase {
  public readonly peerOrServer: string;
  public readonly eventCount: number;
  public readonly transportUsed: SyncTransportType;

  public constructor(props: {
    deviceId: string;
    peerOrServer: string;
    eventCount: number;
    transportUsed: SyncTransportType;
  }) {
    super(props.deviceId, 'Device');
    this.peerOrServer = props.peerOrServer;
    this.eventCount = props.eventCount;
    this.transportUsed = props.transportUsed;
  }
}

export class SyncBatchPulled extends DomainEventBase {
  public readonly sourceDeviceOrServer: string;
  public readonly eventCount: number;
  public readonly transportUsed: SyncTransportType;

  public constructor(props: {
    deviceId: string;
    sourceDeviceOrServer: string;
    eventCount: number;
    transportUsed: SyncTransportType;
  }) {
    super(props.deviceId, 'Device');
    this.sourceDeviceOrServer = props.sourceDeviceOrServer;
    this.eventCount = props.eventCount;
    this.transportUsed = props.transportUsed;
  }
}

/**
 * The collection the tenant's own row lives in, on both ends.
 *
 * It is the collection name, not a label: the client's inbox applies a field-level
 * event with `db.collection(entityType)`, so this string is the document's address.
 */
export const COMPANY_SYNC_ENTITY_TYPE = 'companies';

/**
 * Something on the tenant's own row changed: a setting the platform set for them,
 * a print layout, the shop's name.
 *
 * This is the one event for the company document, rather than one event per
 * setting, because the document is one row and its settings are its fields. A new
 * setting therefore costs a new key in `fields`, not a new event, a new payload
 * shape and a new case in every consumer.
 *
 * It declares its replicated document (FieldLevelSyncEvent), which is what makes
 * the change reach the shop's machine: without that declaration the publisher has
 * an aggregate and no fields, and the client's replica keeps the row it had.
 *
 * Fields carry values only; the publisher stamps the event's HLC onto each one.
 */
export class CompanyUpdated extends DomainEventBase implements FieldLevelSyncEvent {
  public readonly companyId: string;
  /** The company-document fields this change touched, with their new values. */
  public readonly changedFields: Readonly<Record<string, unknown>>;
  /** Who made the change, when the caller knows: a platform admin or a tenant user. */
  public readonly changedByUserId: string | null;

  public constructor(props: {
    companyId: string;
    fields: Readonly<Record<string, unknown>>;
    changedByUserId?: string | null;
  }) {
    super(props.companyId, 'Company');
    this.companyId = props.companyId;
    this.changedFields = props.fields;
    this.changedByUserId = props.changedByUserId ?? null;
  }

  /** The tenant's row, as the replication engine addresses it. */
  public get syncTarget(): FieldLevelSyncTarget {
    return {
      entityType: COMPANY_SYNC_ENTITY_TYPE,
      entityId: this.companyId,
      fields: this.changedFields,
    };
  }
}

export class SyncConflictDetected extends DomainEventBase {
  public readonly companyId: string;
  public readonly entityType: string;
  public readonly entityId: string;
  public readonly conflictingFields: string[];

  public constructor(props: {
    conflictId: string;
    companyId: string;
    entityType: string;
    entityId: string;
    conflictingFields: string[];
  }) {
    super(props.conflictId, 'SyncConflict');
    this.companyId = props.companyId;
    this.entityType = props.entityType;
    this.entityId = props.entityId;
    this.conflictingFields = props.conflictingFields;
  }
}

export class SyncConflictResolved extends DomainEventBase {
  public readonly entityType: string;
  public readonly entityId: string;
  public readonly resolvedByUserId: string | null;

  public constructor(props: {
    conflictId: string;
    entityType: string;
    entityId: string;
    resolvedByUserId: string | null;
  }) {
    super(props.conflictId, 'SyncConflict');
    this.entityType = props.entityType;
    this.entityId = props.entityId;
    this.resolvedByUserId = props.resolvedByUserId;
  }
}
