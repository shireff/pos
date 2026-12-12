import { Db, Collection } from 'mongodb';
import { IdempotencyStore } from '@packages/application-sync';

interface AppliedDoc {
  _id: string;
  applied_at: Date;
}

/**
 * MongoDB-backed IdempotencyStore over `applied_events_cache` (migration 012).
 *
 * The in-memory version is fine for a simulation and wrong for a till: a restart
 * would forget which events it had applied and apply them again, and a replayed
 * event that no longer converges on its own (a conflict record, a projection that
 * appends) would be applied twice. The collection already existed; nothing wrote
 * to it.
 */
export class MongoIdempotencyStore implements IdempotencyStore {
  private readonly collection: Collection<AppliedDoc>;

  public constructor(db: Db, collectionName = 'applied_events_cache') {
    this.collection = db.collection<AppliedDoc>(collectionName);
  }

  public async isApplied(eventId: string): Promise<boolean> {
    return (await this.collection.findOne({ _id: eventId })) !== null;
  }

  public async markApplied(eventId: string): Promise<void> {
    // Upsert rather than insert: two passes racing over one event must not turn a
    // duplicate into an exception that fails the whole batch.
    await this.collection.updateOne(
      { _id: eventId },
      { $set: { applied_at: new Date() } },
      { upsert: true },
    );
  }
}
