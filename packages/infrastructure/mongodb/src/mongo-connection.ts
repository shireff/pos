import { MongoClient, Db } from 'mongodb';
import { DEFAULT_DATABASE_NAME } from './database-name';
import {
  getEncryptionStatus,
  initEncryption,
  setEncryptionDegraded,
  type EncryptionStatus,
} from './encryption';

const DEFAULT_LOCAL_URI = process.env.MONGODB_URI ?? 'mongodb://localhost:27017';
const DEFAULT_DB_NAME = process.env.MONGODB_DB_NAME ?? DEFAULT_DATABASE_NAME;

/**
 * MongoConnection manages the singleton connection to the local embedded MongoDB instance.
 * Encryption is initialized after connection is established.
 */
export class MongoConnection {
  private static instance: MongoConnection | null = null;
  private client: MongoClient;
  private dbInstance: Db | null = null;
  private readonly uri: string;
  private readonly dbName: string;

  private constructor(uri: string, dbName: string) {
    this.uri = uri;
    this.dbName = dbName;
    this.client = new MongoClient(uri, {
      // Keep a warm socket so an idle/paused cluster doesn't force a full
      // reconnection on the next request.
      minPoolSize: 1,
      maxPoolSize: 10,
      // Bound how long we wait for a server — fail fast instead of hanging.
      serverSelectionTimeoutMS: 30_000,
      connectTimeoutMS: 30_000,
      socketTimeoutMS: 0,
      maxIdleTimeMS: 0,
    });
  }

  public static getInstance(uri?: string, dbName?: string): MongoConnection {
    if (!MongoConnection.instance) {
      MongoConnection.instance = new MongoConnection(
        uri ?? DEFAULT_LOCAL_URI,
        dbName ?? DEFAULT_DB_NAME,
      );
    }
    return MongoConnection.instance;
  }

  /**
   * Establishes connection and initialises field-level encryption.
   *
   * Encryption never comes up silently broken (Security.md §3.1):
   *  - production refuses to start at all, because that is where the data is real;
   *  - development and test come up in an explicit degraded mode that is logged,
   *    reported by the health endpoint, and refuses the operations that actually
   *    need an encrypted field (encrypt/decrypt throw EncryptionUnavailableError)
   *    while the rest of the shop keeps working.
   * A missing prebuilt libmongocrypt binary must not close a shop's till.
   */
  public async connect(): Promise<void> {
    if (this.dbInstance) return;
    await this.client.connect();

    try {
      await initEncryption(this.client);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);

      if (process.env.NODE_ENV === 'production') {
        await this.client.close().catch(() => undefined);
        throw new Error(
          `MongoConnection: field-level encryption could not be initialised and NODE_ENV=production, refusing to start: ${reason}`,
        );
      }

      setEncryptionDegraded(reason);
      console.warn(
        `[MongoConnection] DEGRADED: field-level encryption unavailable (${reason}). ` +
          'Operations that need encrypted fields will be refused; everything else runs. ' +
          'This is never allowed in production.',
      );
    }

    this.dbInstance = this.client.db(this.dbName);
  }

  /** The live encryption mode, for the health endpoint and for diagnostics. */
  public encryptionStatus(): EncryptionStatus {
    return getEncryptionStatus();
  }

  /**
   * Returns the active Db instance.
   * Throws if connect() has not been called first.
   */
  public db(): Db {
    if (!this.dbInstance) {
      throw new Error('MongoConnection is not connected. Call connect() first.');
    }
    return this.dbInstance;
  }

  /**
   * Returns the raw MongoClient.
   */
  public getClient(): MongoClient {
    return this.client;
  }

  /**
   * Closes the connection and resets the singleton.
   */
  public async disconnect(): Promise<void> {
    await this.client.close();
    this.dbInstance = null;
    MongoConnection.instance = null;
  }
}

/**
 * Returns the active Db instance, establishing the connection on first use.
 * Mirrors the `getMongoDb()` helper used by the backend so that repository
 * modules can resolve the same singleton connection.
 */
export async function getMongoDb(): Promise<Db> {
  const connection = MongoConnection.getInstance();
  await connection.connect();
  return connection.db();
}
