/* eslint-disable no-console */
/* eslint-disable @typescript-eslint/no-explicit-any */
import crypto from 'crypto';

// Credentials are never committed. Supply them through the environment
// (npm run mongo:seed loads .env via dotenv-cli) before running this seed.
const ENV_SUPER_ADMIN_EMAIL = 'SUPER_ADMIN_EMAIL';
const ENV_SUPER_ADMIN_PASSWORD = 'SUPER_ADMIN_PASSWORD';
const ENV_SUPER_ADMIN_MFA_SECRET = 'SUPER_ADMIN_MFA_SECRET';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(
      `Missing required environment variable ${name}. Set it in .env before running the platform admin seed. There is no default value.`,
    );
  }
  return value;
}

function createPasswordHash(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 64);
  return `scrypt$${salt}$${derivedKey.toString('hex')}`;
}

export async function seed(db: any) {
  const superAdminEmail = requireEnv(ENV_SUPER_ADMIN_EMAIL);
  const superAdminPassword = requireEnv(ENV_SUPER_ADMIN_PASSWORD);
  const superAdminMfaSecret = requireEnv(ENV_SUPER_ADMIN_MFA_SECRET);

  const col = db.collection('platform_admins');
  const now = new Date();

  const seedDocument: Record<string, unknown> = {
    _id: crypto.randomUUID(),
    email: superAdminEmail,
    role: 'super_admin',
    password_hash: createPasswordHash(superAdminPassword),
    mfa_secret: superAdminMfaSecret,
    is_mfa_enrolled: true,
    is_active: true,
    failed_login_attempts: 0,
    // MongoDB $jsonSchema bsonType ['date','null'] requires a BSON null,
    // not a JS undefined. Omitting the field satisfies 'moderate' validation.
    created_at: now,
    updated_at: now,
  };

  // Always upsert with $set so re-running the seed fixes a stale hash.
  const { _id, email, ...setFields } = seedDocument;

  try {
    await col.updateOne(
      { email: superAdminEmail },
      {
        $set: setFields,
        $setOnInsert: { _id, email },
      },
      { upsert: true },
    );
  } catch (err: any) {
    if (err?.code === 121) {
      // Schema validation rejected the document — log details and rethrow
      // so the operator knows what field failed instead of silently falling
      // back to a shape that may be missing required fields.
      console.error('Platform admin seed failed schema validation:', err.errInfo ?? err.message);
      throw err;
    }
    throw err;
  }

  console.log(`Seeded platform super admin: ${superAdminEmail}`);
}
