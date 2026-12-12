import { Db } from 'mongodb';
import { FieldState } from '@packages/domain-sync';
import { ReplicaStore } from '@packages/application-sync';

/**
 * MongoReplicaStore applies resolved field values back to the real entity
 * collections. Used by the conflict-resolution endpoint so a resolved winner
 * is written through to the document that owns the conflicting field.
 */
export class MongoReplicaStore implements ReplicaStore {
  public constructor(private readonly db: Db) {}

  public async applyClassA(): Promise<void> {
    // Class A is event-sourced; the projection is maintained by the inbox
    // processor, so no inline mutation is required here.
  }

  public async getFieldStates(
    entityType: string,
    entityId: string,
  ): Promise<Record<string, FieldState>> {
    const coll = this.db.collection(entityType);
    const doc = await coll.findOne({ _id: entityId } as any, { projection: { _id: 0 } });
    const result: Record<string, FieldState> = {};
    const serverHlc = { time: 0, logical: 0, nodeId: 'server' } as unknown as FieldState['hlc'];
    if (doc) {
      for (const [field, value] of Object.entries(doc)) {
        result[field] = { value, hlc: serverHlc };
      }
    }
    return result;
  }

  /**
   * Applies merged field states to the local row, creating it when the device has
   * never held that document.
   *
   * The upsert is the bootstrap. A shop that has just been installed, or a device
   * that was replaced, holds no row at all; without this the first event for it
   * matched nothing, updated nothing, and said nothing — the device reported a
   * clean sync while the row it needed was still missing. Creating the document
   * from the fields the event carries is what makes "the client has never seen
   * this entity" a normal case rather than a silent no-op.
   *
   * A payload that cannot form a valid document (a collection whose validator
   * requires more than the event carries) is left to fail loudly: that is a
   * producer sending too little, and swallowing it would recreate exactly the
   * silence this fixes.
   */
  public async putFieldStates(
    entityType: string,
    entityId: string,
    states: Record<string, FieldState>,
  ): Promise<void> {
    const set: Record<string, unknown> = {};
    for (const [field, state] of Object.entries(states)) {
      set[field] = state.value;
    }
    const coll = this.db.collection(entityType);
    await coll.updateOne(
      { _id: entityId } as any,
      { $set: set, $setOnInsert: { _id: entityId } } as any,
      { upsert: true },
    );
  }
}
