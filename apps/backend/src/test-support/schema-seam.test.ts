/**
 * The seam between the application and the database.
 *
 * Every defect the end-to-end run found was a writer disagreeing with a
 * collection validator, and the rest of the suite cannot see that class: a test
 * with an in-memory repository never meets a $jsonSchema. This file is the one
 * place that starts a real mongod, applies the real migrations in registry
 * order, and then performs the smallest real write on each collection the master
 * panel and the till's sign-in touch.
 *
 * It needs a mongod binary. Point SMART_RETAIL_MONGOD_BIN at one, or have
 * `mongod` on PATH. Without it the tests skip with that reason rather than
 * passing quietly, so a CI that lacks mongod shows a skip.
 *
 * Run it with:  npx vitest run apps/backend/src/test-support/schema-seam.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

const MONGOD =
  process.env.SMART_RETAIL_MONGOD_BIN?.trim() ||
  (spawnSync('mongod', ['--version'], { encoding: 'utf-8' }).status === 0 ? 'mongod' : '');

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'packages/infrastructure/mongodb/migrations');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

async function waitForPing(uri: string, timeoutMs = 60_000): Promise<void> {
  const { MongoClient } = await import('mongodb');
  const deadline = Date.now() + timeoutMs;
  let last = 'no attempt';
  while (Date.now() < deadline) {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 500 });
    try {
      await client.connect();
      await client.db('admin').command({ ping: 1 });
      await client.close();
      return;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      await client.close().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`mongod did not answer at ${uri}: ${last}`);
}

// The suite is skipped, not failed, when there is no engine to run it against.
const describeWithMongod = MONGOD ? describe : describe.skip;

describeWithMongod(`schema seam: writers against the real validators (needs mongod: ${MONGOD || 'not found'})`, () => {
  let mongod: ChildProcess | undefined;
  let dataDir = '';
  let uri = '';
  let client: import('mongodb').MongoClient | undefined;
  let db: import('mongodb').Db;

  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sros-seam-'));
    const port = await freePort();
    uri = `mongodb://127.0.0.1:${port}`;
    mongod = spawn(MONGOD, ['--dbpath', dataDir, '--port', String(port), '--bind_ip', '127.0.0.1'], {
      stdio: 'ignore',
    });
    await waitForPing(uri);

    // The application's own connection reads these, so they must be set before
    // any module that caches a client is imported.
    process.env.MONGODB_URI = uri;
    process.env.MONGODB_DB_NAME = 'smart_retail_os';
    process.env.JWT_SECRET = 'schema-seam-secret-0123456789abcdef';
    process.env.DB_MASTER_KEY = 'ab'.repeat(96);

    const { MongoClient } = await import('mongodb');
    client = new MongoClient(uri);
    await client.connect();
    db = client.db('smart_retail_os');

    const { MigrationRunner } = await import('@packages/infrastructure-mongodb/src/migration-runner');
    await new MigrationRunner(db, MIGRATIONS_DIR).up();
  }, 120_000);

  afterAll(async () => {
    await client?.close();
    if (mongod) {
      mongod.kill('SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('applies every migration, so a later write meets a real validator', async () => {
    const applied = await db.collection('_migrations').find({}).toArray();
    expect(applied.length).toBeGreaterThan(40);
  });

  it('provisions a tenant through the master panel path', async () => {
    const { ProvisionTenant } = await import('@packages/application-identity');
    const { MongoTenantProvisioning } = await import('../../src/lib/tenant-provisioning');
    const { ScryptPasswordHasher } = await import('../../src/lib/password');

    const provisioner = new ProvisionTenant(new MongoTenantProvisioning(), new ScryptPasswordHasher());
    const result = await provisioner.execute({
      name: 'Seam Grocery',
      slug: 'seam-grocery',
      businessType: 'grocery',
      defaultCurrency: 'EGP',
      defaultLanguage: 'ar',
      timezone: 'Africa/Cairo',
      branchName: 'Seam Main',
      owner: {
        name: 'Seam Owner',
        email: 'owner@seam.local',
        phone: '+201500000000',
        password: 'SeamPass@2026',
      },
    });

    const company = await db.collection('companies').findOne({ slug: 'seam-grocery' });
    expect(company).not.toBeNull();
    expect(result).toBeTruthy();
    expect(await db.collection('subscriptions').countDocuments({ company_id: company?._id })).toBe(1);
    expect(await db.collection('user_branch_roles').countDocuments({})).toBeGreaterThan(0);
    // A shop with no warehouse cannot stock or sell anything.
    const warehouses = await db.collection('warehouses').find({ company_id: company?._id }).toArray();
    expect(warehouses.length).toBe(1);
    expect(warehouses[0].is_default).toBe(true);
  });

  it('creates a sellable product: one row, one variant, the sku and the price', async () => {
    const { CreateProductUseCase } = await import('@packages/application-catalog');
    const { MongoProductRepository, MongoCategoryRepository } = await import('../../src/lib/mongo-catalog-repository');
    const company = await db.collection('companies').findOne({ slug: 'seam-grocery' });

    const useCase = new CreateProductUseCase(new MongoProductRepository(), new MongoCategoryRepository());
    const product = await useCase.execute({
      companyId: String(company?._id),
      name: 'Seam Rice 1kg',
      sku: 'SEAM-RICE-1',
      sellingPricePiasters: 3500,
      costPricePiasters: 2500,
    });

    const products = db.collection<{ _id: string; sku?: string; status?: string }>('products');
    const row = await products.findOne({ _id: product.id });
    expect(row?.sku).toBe('SEAM-RICE-1');
    expect(row?.status).toBe('active');

    const variants = await db
      .collection<{ product_id: string; sku?: string; price_piasters?: number }>('product_variants')
      .find({ product_id: product.id })
      .toArray();
    expect(variants.length).toBe(1);
    expect(variants[0].sku).toBe('SEAM-RICE-1');
    expect(variants[0].price_piasters).toBe(3500);

    // A second product with no sku sent must get its own code, not an empty one
    // that collides on the unique index.
    const second = await useCase.execute({
      companyId: String(company?._id),
      name: 'Seam Oil 1L',
      sellingPricePiasters: 5500,
      costPricePiasters: 4000,
    });
    const secondRow = await products.findOne({ _id: second.id });
    expect(secondRow?.sku).toMatch(/^SKU-\d{4}$/);
  });

  it('stores a refresh token for a signed-in user', async () => {
    const { MongoRefreshTokenRepository } = await import('../../src/lib/refresh-tokens');
    const company = await db.collection('companies').findOne({ slug: 'seam-grocery' });
    const user = await db.collection('users').findOne({ company_id: company?._id });

    await new MongoRefreshTokenRepository().save({
      tokenHash: 'seam-token-hash',
      userId: String(user?._id),
      companyId: String(company?._id),
      tenantSlug: 'seam-grocery',
      branchRoles: ['sales.create'],
      deviceId: null,
      issuedAt: new Date().toISOString(),
      revokedAt: null,
    });

    const stored = await db.collection('refresh_tokens').findOne({ token_hash: 'seam-token-hash' });
    expect(stored?.tenant_slug).toBe('seam-grocery');
  });

  it('appends an audit entry for a login', async () => {
    const { recordAuditEntryFor } = await import('../../src/lib/audit-log');
    const company = await db.collection('companies').findOne({ slug: 'seam-grocery' });
    const user = await db.collection('users').findOne({ company_id: company?._id });

    await recordAuditEntryFor(
      { companyId: String(company?._id), actorUserId: String(user?._id), deviceId: 'seam-device' },
      { actionCode: 'user.login', entityType: 'user', entityId: String(user?._id), after: { authMethod: 'online' } },
    );

    const entry = await db.collection('audit_entries').findOne({ action_code: 'user.login' });
    expect(entry).not.toBeNull();
  });

  it('writes no order at all when the header write fails', async () => {
    // A desktop install runs a standalone mongod, so a sale cannot be one
    // transaction. The guarantee is instead that the header is written last: force
    // the header to fail and nothing of the sale may exist afterwards.
    const { MongoOrderRepository } = await import(
      '@packages/infrastructure-mongodb/repositories/sales-order.repository'
    );
    const company = await db.collection('companies').findOne({ slug: 'seam-grocery' });
    const branch = await db.collection('branches').findOne({ company_id: company?._id });
    const user = await db.collection('users').findOne({ company_id: company?._id });
    const variant = await db.collection('product_variants').findOne({});

    const orderId = 'seam-order-header-fails';
    const order = {
      id: orderId,
      companyId: String(company?._id),
      branchId: String(branch?._id),
      cashierId: String(user?._id),
      clientTxnId: 'seam-txn-1',
      status: 'not-a-status-the-schema-allows',
      subtotalPiasters: 3500,
      discountTotalPiasters: 0,
      taxTotalPiasters: 0,
      grandTotalPiasters: 3500,
      tenderedPiasters: 5000,
      changePiasters: 1500,
      lines: [
        {
          id: 'seam-line-1',
          orderId,
          productVariantId: String(variant?._id),
          quantity: 1,
          unitPricePiasters: 3500,
          discountAmountPiasters: 0,
          taxAmountPiasters: 0,
          costSnapshotPiasters: 0,
          productName: 'Seam Rice 1kg',
          sku: 'SEAM-RICE-1',
        },
      ],
      payments: [{ id: 'seam-payment-1', orderId, tenderType: 'cash', amountPiasters: 5000 }],
    };

    await expect(new MongoOrderRepository().save(order as never)).rejects.toBeTruthy();

    const orders = db.collection<{ _id: string }>('orders');
    const orderLines = db.collection<{ order_id: string }>('order_lines');
    const payments = db.collection<{ order_id: string }>('payments');
    expect(await orders.countDocuments({ _id: orderId })).toBe(0);
    expect(await orderLines.countDocuments({ order_id: orderId })).toBe(0);
    expect(await payments.countDocuments({ order_id: orderId })).toBe(0);
  });

  it('signs in at the till through the real login route', async () => {
    const { NextRequest } = await import('next/server');
    const { POST } = await import('../../src/app/api/auth/login/route');

    const request = new NextRequest('http://seam-grocery.localhost:3001/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@seam.local',
        password: 'SeamPass@2026',
        deviceFingerprint: 'seam-till-1',
        deviceType: 'desktop',
      }),
    });

    const response = await POST(request);
    const body = (await response.json()) as {
      success: boolean;
      data?: { accessToken?: string };
      error?: { code: string; message: string };
    };
    expect(body.error?.message ?? '').toBe('');
    expect(body.success).toBe(true);
    expect(body.data?.accessToken).toBeTruthy();
  }, 60_000);
});
