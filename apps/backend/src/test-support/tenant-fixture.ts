import { Db, MongoClient } from 'mongodb';
import { scryptSync } from 'node:crypto';
import { getMongoDbName, getMongoUri } from '../lib/cloud-db';

/**
 * The tenant the database-gated route tests run against.
 *
 * Those tests skipped whenever no database was reachable, and when one was
 * reachable they failed: they query tenant `company-1` and a product called
 * `product-1`, and nothing created either. The demo seed makes a company called
 * `demo-company-001`, so the tests were asserting against data no command in this
 * repository produces. A suite that only ever skips is not coverage, and a suite
 * that fails the moment a database appears teaches people to ignore it.
 *
 * This module creates exactly what those tests read, and nothing else:
 *
 *   - `company-1`, the tenant the test tokens are minted for;
 *   - `product-1`, the read-only product the list, detail and stock tests share;
 *   - one product per mutating test, so a PATCH, an archive, a new variant or a
 *     generated barcode cannot change what another test reads. Before this, the
 *     detail test expected `product-1` to be called "Coffee Beans" while the
 *     PATCH test renamed that same id to "Coffee Beans Premium": whichever ran
 *     second failed;
 *   - one variant of `product-1` and one stock movement, so the stock route has
 *     a warehouse to report.
 *
 * Seeding is idempotent (`replaceOne … upsert`) and memoised per process, so
 * several test files can run in parallel without racing each other. Mutating
 * tests own their ids, so the shared product is never written.
 */
export const FIXTURE_COMPANY = 'company-1';

export const FIXTURE_PRODUCTS = {
  /** Read by the list, detail and stock tests. Never mutated. */
  shared: 'product-1',
  /** Owned by the PATCH test. */
  patch: 'product-patch-1',
  /** Owned by the archive test. */
  archive: 'product-archive-1',
  /** Owned by the add-variant test. */
  variant: 'product-variants-1',
  /** Owned by the barcode test. */
  barcode: 'product-barcode-1',
} as const;

/** The variant of the shared product that the stock movement hangs off. */
export const FIXTURE_VARIANT = 'variant-1';

/** The warehouse the stock route reports, as the stock test expects it. */
export const FIXTURE_WAREHOUSE = 'main';

const CREATED_AT = new Date('2026-01-01T00:00:00.000Z');

function productDoc(id: string, name: string): Record<string, unknown> {
  return {
    _id: id,
    company_id: FIXTURE_COMPANY,
    name,
    description: 'fresh beans',
    category_id: null,
    image_url: null,
    base_unit_id: null,
    product_type: 'simple',
    is_bundle: false,
    is_serialized: false,
    requires_batch_tracking: false,
    is_deleted: false,
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
  };
}

/**
 * The tenant the login test signs in to.
 *
 * `POST /api/auth/login` resolves the tenant from the link (or `X-Tenant-Slug`)
 * and then looks the user up inside that tenant's company, so a login test needs
 * a company with a slug, a user with a real password hash, and nothing else —
 * the device is registered by the login itself.
 */
export const FIXTURE_LOGIN = {
  slug: 'qa-tenant',
  companyId: 'company-demo',
  email: 'demo@smartretail.local',
  password: 'password123',
} as const;

let seeded: Promise<void> | undefined;

/** Seeds the fixture once per process. Safe to call from every test. */
export function ensureTenantFixture(): Promise<void> {
  seeded ??= seed();
  return seeded;
}

async function seed(): Promise<void> {
  const client = new MongoClient(getMongoUri(), { serverSelectionTimeoutMS: 2000 });
  await client.connect();
  try {
    const db: Db = client.db(getMongoDbName());
    await seedInto(db);
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** The seeding itself, against a database the caller already holds open. */
export async function seedInto(db: Db): Promise<void> {
  const products = db.collection('products');
  const names: Record<string, string> = {
    [FIXTURE_PRODUCTS.shared]: 'Coffee Beans',
    [FIXTURE_PRODUCTS.patch]: 'Coffee Beans (patch)',
    [FIXTURE_PRODUCTS.archive]: 'Coffee Beans (archive)',
    [FIXTURE_PRODUCTS.variant]: 'Coffee Beans (variant)',
    [FIXTURE_PRODUCTS.barcode]: 'Coffee Beans (barcode)',
  };

  for (const [id, name] of Object.entries(names)) {
    await products.replaceOne({ _id: id as never }, productDoc(id, name), { upsert: true });
  }

  // Every fixture product carries one variant: a price, a SKU and a barcode live
  // on the variant, and the barcode use case assigns the code to the product's
  // first variant, so a product without one cannot be given a barcode at all.
  const variants: { id: string; productId: string; sku: string }[] = [
    { id: FIXTURE_VARIANT, productId: FIXTURE_PRODUCTS.shared, sku: 'COF-250' },
    { id: 'variant-patch-1', productId: FIXTURE_PRODUCTS.patch, sku: 'COF-PAT' },
    { id: 'variant-archive-1', productId: FIXTURE_PRODUCTS.archive, sku: 'COF-ARC' },
    { id: 'variant-variants-1', productId: FIXTURE_PRODUCTS.variant, sku: 'COF-VAR' },
    { id: 'variant-barcode-1', productId: FIXTURE_PRODUCTS.barcode, sku: 'COF-BAR' },
  ];

  for (const variant of variants) {
    await db.collection('product_variants').replaceOne(
      { _id: variant.id as never },
      {
        _id: variant.id,
        company_id: FIXTURE_COMPANY,
        product_id: variant.productId,
        sku: variant.sku,
        barcode: null,
        attributes_json: {},
        price_piasters: 2500,
        cost_piasters: 1800,
        is_deleted: false,
      },
      { upsert: true },
    );
  }

  // The add-variant test creates SKU VAR-001 on its own product; clearing that
  // product's variants keeps the test repeatable against a database that is not
  // fresh.
  await db
    .collection('product_variants')
    .deleteMany({ product_id: FIXTURE_PRODUCTS.variant, sku: 'VAR-001' });

  // ── The login tenant ──────────────────────────────────────────────────────
  await db.collection('companies').replaceOne(
    { _id: FIXTURE_LOGIN.companyId as never },
    {
      _id: FIXTURE_LOGIN.companyId,
      slug: FIXTURE_LOGIN.slug,
      name: 'QA tenant',
      is_deleted: false,
      created_at: CREATED_AT,
      updated_at: CREATED_AT,
    },
    { upsert: true },
  );

  const salt = 'fixed-qa-salt';
  const derived = scryptSync(FIXTURE_LOGIN.password, Buffer.from(salt, 'hex'), 64);
  await db.collection('users').replaceOne(
    { _id: 'user-demo-1' as never },
    {
      _id: 'user-demo-1',
      company_id: FIXTURE_LOGIN.companyId,
      name: 'QA cashier',
      email: FIXTURE_LOGIN.email,
      // Same format the backend writes: scrypt$<saltHex>$<keyHex>.
      password_hash: `scrypt$${salt}$${derived.toString('hex')}`,
      is_active: true,
      is_deleted: false,
      created_at: CREATED_AT,
      updated_at: CREATED_AT,
    },
    { upsert: true },
  );

  await db.collection('stock_movement_events').replaceOne(
    { _id: 'stock-movement-1' as never },
    {
      _id: 'stock-movement-1',
      company_id: FIXTURE_COMPANY,
      product_id: FIXTURE_PRODUCTS.shared,
      product_variant_id: FIXTURE_VARIANT,
      warehouse_id: FIXTURE_WAREHOUSE,
      event_type: 'stock_received',
      quantity_delta: 24,
      occurred_at: CREATED_AT,
      recorded_at: CREATED_AT,
    },
    { upsert: true },
  );
}
