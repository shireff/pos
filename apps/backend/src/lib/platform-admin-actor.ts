import { PlatformAdminUser, type PlatformAdminRole } from '@packages/domain-platform-admin';
import { getMongoDb } from './cloud-db';
import { ForbiddenError } from './errors';
import { requirePlatformAdmin, type AuthenticatedRequest } from './rbac';

interface PlatformAdminDoc {
  _id: string;
  email: string;
  name?: string;
  password_hash: string;
  role: PlatformAdminRole;
  mfa_secret?: string | null;
  is_mfa_enrolled?: boolean;
  is_active: boolean;
  failed_login_attempts?: number;
  locked_until?: Date | null;
  created_at?: Date;
  updated_at?: Date;
}

/**
 * Loads the platform administrator named by an already-verified admin token.
 *
 * The id comes from the token, never from a request body, a query string or
 * "the first active admin row". That distinction is the whole point: an audit
 * entry that names the wrong administrator is worse than no entry, because it
 * reads as a complete record while being false.
 */
export async function loadPlatformAdmin(adminId: string): Promise<PlatformAdminUser | null> {
  const db = await getMongoDb();
  const doc = await db.collection<PlatformAdminDoc>('platform_admins').findOne({ _id: adminId });
  if (!doc) return null;

  return PlatformAdminUser.reconstitute({
    id: String(doc._id),
    name: doc.name ?? doc.email.split('@')[0],
    email: doc.email,
    passwordHash: doc.password_hash,
    role: doc.role,
    mfaSecret: doc.mfa_secret ?? null,
    isMfaEnrolled: Boolean(doc.mfa_secret),
    isActive: doc.is_active,
    failedLoginAttempts: doc.failed_login_attempts ?? 0,
    lockedUntil: doc.locked_until ? new Date(doc.locked_until).toISOString() : null,
    createdAt: doc.created_at ? new Date(doc.created_at).toISOString() : new Date().toISOString(),
    updatedAt: doc.updated_at ? new Date(doc.updated_at).toISOString() : new Date().toISOString(),
  });
}

/** The acting administrator, resolved from the token and confirmed to exist. */
export interface PlatformAdminActor {
  adminId: string;
  admin: PlatformAdminUser;
}

/**
 * Gate + actor resolution for every platform-admin route that mutates state.
 *
 * A valid token for an account that has since been deleted or deactivated is
 * refused with 403 rather than treated as an unknown credential: the caller did
 * authenticate, but the account is no longer allowed to act.
 */
export async function requirePlatformAdminActor(
  request: AuthenticatedRequest,
): Promise<PlatformAdminActor> {
  const { adminId } = await requirePlatformAdmin(request);
  const admin = await loadPlatformAdmin(adminId);

  if (!admin || !admin.isActive) {
    throw new ForbiddenError(undefined, 'This platform admin account is not active');
  }

  return { adminId, admin };
}
