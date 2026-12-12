import { Db, Document } from 'mongodb';
import { BackupCollectionSnapshot, RestoreTarget } from '@packages/infrastructure-backup';

/**
 * MongoBackupRestoreTarget — applies a decrypted snapshot back to the datastore.
 * For each collection it replaces the company's documents (delete + insert),
 * giving a clean point-in-time restore. System collections are never touched.
 */
export class MongoBackupRestoreTarget implements RestoreTarget {
  public constructor(private readonly db: Db) {}

  public async restoreCollections(
    companyId: string,
    collections: BackupCollectionSnapshot[],
  ): Promise<{ restoredCollections: number; restoredRows: number }> {
    // Prove the whole snapshot is writable before a single live document is
    // deleted. The restore replaces each collection's documents, so a document
    // the validator refuses halfway through used to leave that collection empty:
    // a failed restore lost data instead of changing nothing.
    for (const { name, documents } of collections) {
      await this.checkWritable(name, documents);
    }

    let restoredCollections = 0;
    let restoredRows = 0;

    for (const { name, documents } of collections) {
      const coll = this.db.collection(name);
      await coll.deleteMany({ company_id: companyId });
      if (documents.length > 0) {
        await coll.insertMany(documents, { ordered: false });
      }
      restoredCollections += 1;
      restoredRows += documents.length;
    }

    return { restoredCollections, restoredRows };
  }

  /**
   * Inserts the snapshot into a throwaway collection that carries the same
   * validator, so the database itself answers whether these documents would be
   * accepted. The throwaway is dropped whatever the answer is.
   */
  private async checkWritable(name: string, documents: Document[]): Promise<void> {
    if (documents.length === 0) return;
    const info = (await this.db.listCollections({ name }).toArray()) as Array<{
      options?: { validator?: Document };
    }>;
    const validator = info[0]?.options?.validator;
    const scratch = `_restore_check_${name}`.slice(0, 118);

    await this.db.dropCollection(scratch).catch(() => undefined);
    try {
      await this.db.createCollection(scratch, {
        ...(validator ? { validator } : {}),
        validationLevel: 'strict',
        validationAction: 'error',
      });
      await this.db.collection(scratch).insertMany(documents, { ordered: false });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Restore refused for ${name}: ${message}`, { cause: error });
    } finally {
      await this.db.dropCollection(scratch).catch(() => undefined);
    }
  }
}
