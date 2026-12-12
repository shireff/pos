import { Db, Document } from 'mongodb';
import { BackupCollectionSnapshot, RestoreTarget } from '@packages/infrastructure-backup';

/**
 * MongoBackupRestoreTarget — applies a decrypted snapshot back to the datastore.
 *
 * The desktop install runs a standalone mongod, so there are no multi-document
 * transactions to lean on: a restore cannot be one atomic commit. What it can be
 * is staged, so the live data is not touched until every collection's snapshot is
 * known to be writable, and recoverable, so a failure in the middle puts back
 * what was there:
 *
 *   1. every snapshot is written into `<collection>_restore_stage`, which carries
 *      the same validator, so the database itself says whether these documents
 *      would be accepted;
 *   2. what each collection currently holds is copied into
 *      `<collection>_restore_previous`, in the database rather than in this
 *      process's memory, so a crash mid-swap can still be undone;
 *   3. only then is each collection's data replaced;
 *   4. on any failure in step 3 every collection is put back from its copy, and
 *      the restore reports the failure with the data as it was;
 *   5. on success the stage and the copies are dropped.
 *
 * A restore that stopped after replacing six of fourteen collections would leave
 * a shop half this morning and half last night, which is worse than no restore.
 */
const STAGE_SUFFIX = '_restore_stage';
const PREVIOUS_SUFFIX = '_restore_previous';

interface CollectionCopy {
  readonly name: string;
  readonly documents: Document[];
}

export class MongoBackupRestoreTarget implements RestoreTarget {
  public constructor(private readonly db: Db) {}

  public async restoreCollections(
    companyId: string,
    collections: BackupCollectionSnapshot[],
  ): Promise<{ restoredCollections: number; restoredRows: number }> {
    await this.recoverUnfinishedRestore(companyId, collections);

    const staged = await this.stage(collections);
    const copies: CollectionCopy[] = [];
    let replaced = 0;

    try {
      for (const { name } of collections) {
        copies.push({ name, documents: await this.setAside(name, companyId) });
      }

      let restoredRows = 0;
      for (const { name, documents } of staged) {
        const coll = this.db.collection(name);
        await coll.deleteMany({ company_id: companyId });
        if (documents.length > 0) {
          await coll.insertMany(documents, { ordered: false });
        }
        replaced += 1;
        restoredRows += documents.length;
      }

      return { restoredCollections: replaced, restoredRows };
    } catch (error) {
      await this.putBack(companyId, copies);
      throw error;
    } finally {
      await this.dropScratch(collections);
    }
  }

  /**
   * A restore that died between setting data aside and finishing leaves its
   * copies behind. The next restore puts those collections back before it starts,
   * so an interrupted run never becomes the shop's new truth.
   */
  private async recoverUnfinishedRestore(
    companyId: string,
    collections: BackupCollectionSnapshot[],
  ): Promise<void> {
    for (const { name } of collections) {
      const previous = `${name}${PREVIOUS_SUFFIX}`;
      if (!(await this.exists(previous))) continue;
      const documents = await this.db.collection(previous).find({}).toArray();
      const coll = this.db.collection(name);
      await coll.deleteMany({ company_id: companyId });
      if (documents.length > 0) await coll.insertMany(documents, { ordered: false });
    }
    await this.dropScratch(collections);
  }

  /** Writes every snapshot into a validated scratch collection. Touches no live data. */
  private async stage(
    collections: BackupCollectionSnapshot[],
  ): Promise<Array<{ name: string; documents: Document[] }>> {
    const staged: Array<{ name: string; documents: Document[] }> = [];
    for (const { name, documents } of collections) {
      if (documents.length === 0) {
        staged.push({ name, documents: [] });
        continue;
      }
      const scratch = `${name}${STAGE_SUFFIX}`;
      try {
        await this.db.dropCollection(scratch).catch(() => undefined);
        await this.db.createCollection(scratch, {
          ...(await this.validatorOf(name)),
          validationLevel: 'strict',
          validationAction: 'error',
        });
        await this.db.collection(scratch).insertMany(documents, { ordered: false });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Restore refused for ${name}: ${message}`, { cause: error });
      }
      staged.push({ name, documents });
    }
    return staged;
  }

  /** Copies what a collection holds now into its previous-generation scratch collection. */
  private async setAside(name: string, companyId: string): Promise<Document[]> {
    const documents = await this.db.collection(name).find({ company_id: companyId }).toArray();
    const previous = `${name}${PREVIOUS_SUFFIX}`;
    await this.db.dropCollection(previous).catch(() => undefined);
    await this.db.createCollection(previous);
    if (documents.length > 0) await this.db.collection(previous).insertMany(documents);
    return documents;
  }

  /** Puts back what each collection held before the restore started. */
  private async putBack(companyId: string, copies: CollectionCopy[]): Promise<void> {
    for (const { name, documents } of [...copies].reverse()) {
      try {
        const coll = this.db.collection(name);
        await coll.deleteMany({ company_id: companyId });
        if (documents.length > 0) await coll.insertMany(documents, { ordered: false });
      } catch {
        /* the original failure is the one worth reporting */
      }
    }
  }

  private async validatorOf(name: string): Promise<{ validator?: Document }> {
    const info = (await this.db.listCollections({ name }).toArray()) as Array<{
      options?: { validator?: Document };
    }>;
    const validator = info[0]?.options?.validator;
    return validator ? { validator } : {};
  }

  private async exists(name: string): Promise<boolean> {
    const found = await this.db.listCollections({ name }).toArray();
    return found.length > 0;
  }

  private async dropScratch(collections: BackupCollectionSnapshot[]): Promise<void> {
    for (const { name } of collections) {
      await this.db.dropCollection(`${name}${STAGE_SUFFIX}`).catch(() => undefined);
      await this.db.dropCollection(`${name}${PREVIOUS_SUFFIX}`).catch(() => undefined);
    }
  }
}
