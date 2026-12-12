import { User } from '@packages/domain-identity';
import type { UserRepository } from '@packages/application-identity';
import { getMongoDb } from './cloud-db';

/**
 * The one Mongo implementation of the identity UserRepository.
 *
 * It carries the offline PIN hash and the PIN lockout state, because both have to
 * be written by the sign-in path itself: an attempt that fails still has to be
 * recorded, and a lockout has to survive a restart (Security.md §2.2).
 */
interface UserDoc {
  _id: string;
  company_id: string;
  name?: string;
  phone?: string;
  email?: string;
  password_hash?: string;
  offline_pin_hash?: string | null;
  offline_pin_failed_attempts?: number;
  offline_pin_locked_until?: Date | null;
  is_active?: boolean;
  default_branch_id?: string | null;
  is_deleted?: boolean;
  created_at?: Date;
  updated_at?: Date;
}

function toIso(value: unknown, fallback?: string): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return fallback ?? new Date().toISOString();
}

function mapDoc(doc: UserDoc): User {
  return User.reconstitute({
    id: String(doc._id),
    companyId: String(doc.company_id),
    name: String(doc.name ?? ''),
    phone: String(doc.phone ?? ''),
    email: String(doc.email ?? ''),
    passwordHash: String(doc.password_hash ?? ''),
    offlinePinHash: doc.offline_pin_hash ? String(doc.offline_pin_hash) : null,
    offlinePinFailedAttempts: Number(doc.offline_pin_failed_attempts ?? 0),
    offlinePinLockedUntil: doc.offline_pin_locked_until
      ? toIso(doc.offline_pin_locked_until)
      : null,
    isActive: Boolean(doc.is_active ?? true),
    defaultBranchId: doc.default_branch_id ? String(doc.default_branch_id) : null,
    isDeleted: Boolean(doc.is_deleted ?? false),
    createdAt: toIso(doc.created_at),
    updatedAt: toIso(doc.updated_at),
  });
}

const NOT_DELETED = { is_deleted: { $ne: true } } as const;

export class MongoUserRepository implements UserRepository {
  public async findById(id: string, companyId: string): Promise<User | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<UserDoc>('users')
      .findOne({ _id: id, company_id: companyId, ...NOT_DELETED });
    return doc ? mapDoc(doc) : null;
  }

  public async findByEmail(email: string, companyId: string): Promise<User | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<UserDoc>('users')
      .findOne({ email, company_id: companyId, ...NOT_DELETED });
    return doc ? mapDoc(doc) : null;
  }

  public async findByPhone(phone: string, companyId: string): Promise<User | null> {
    const db = await getMongoDb();
    const doc = await db
      .collection<UserDoc>('users')
      .findOne({ phone, company_id: companyId, ...NOT_DELETED });
    return doc ? mapDoc(doc) : null;
  }

  public async findAll(companyId: string): Promise<User[]> {
    const db = await getMongoDb();
    const docs = await db
      .collection<UserDoc>('users')
      .find({ company_id: companyId, ...NOT_DELETED })
      .toArray();
    return docs.map(mapDoc);
  }

  public async save(user: User): Promise<void> {
    const db = await getMongoDb();
    await db.collection<UserDoc>('users').updateOne(
      { _id: user.id },
      {
        $set: {
          company_id: user.companyId,
          name: user.name,
          phone: user.phone,
          email: user.email,
          password_hash: user.passwordHash,
          offline_pin_hash: user.offlinePinHash,
          offline_pin_failed_attempts: user.offlinePinFailedAttempts,
          offline_pin_locked_until: user.offlinePinLockedUntil
            ? new Date(user.offlinePinLockedUntil)
            : null,
          is_active: user.isActive,
          default_branch_id: user.defaultBranchId,
          is_deleted: user.isDeleted,
          updated_at: new Date(user.updatedAt),
        },
        $setOnInsert: { _id: user.id, created_at: new Date(user.createdAt) },
      },
      { upsert: true },
    );
  }
}
