/**
 * A stored sale has to read back as the sale it was.
 *
 * The invoice printed a ULID where the goods should be because the repository
 * listed the line's fields by hand on the way out and left four of them behind:
 * the item's name, its sku, how it was taxed and the provision behind the
 * exemption. The same hand-written list existed on the way in, so the tax
 * treatment was never stored either. Nothing failed loudly — the document just
 * said something different from what the shop had recorded.
 *
 * This test is the guard: it writes a sale through the repository, reads it back
 * through the repository, and compares the two. It runs against a real MongoDB
 * (MONGODB_TEST_URI, localhost by default) in a database of its own, and skips
 * when none is reachable, the same way the app's route tests do.
 */
import { describe, expect, it } from 'vitest';
import { MongoClient } from 'mongodb';
import { Order, OrderLine, Payment } from '@packages/domain-sales';

const URI = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017';
const DB_NAME = `sales_round_trip_${Date.now()}`;

async function reachable(): Promise<boolean> {
  const client = new MongoClient(URI, { serverSelectionTimeoutMS: 1500 });
  try {
    await client.connect();
    return true;
  } catch {
    return false;
  } finally {
    await client.close().catch(() => undefined);
  }
}

describe('a stored sale reads back as the sale it was', () => {
  it('keeps the line’s name, sku and tax treatment, and the order’s own facts', async () => {
    if (!(await reachable())) {
      console.warn('[sales round trip] no MongoDB at', URI, '- skipping');
      return;
    }

    // The repository reads its connection from the environment on first use, so
    // the test points it at its own database before touching it.
    process.env.MONGODB_URI = URI;
    process.env.MONGODB_DB_NAME = DB_NAME;

    const { MongoOrderRepository } = await import('./sales-order.repository');
    const { getMongoDb } = await import('../src/mongo-connection');

    const line = OrderLine.create({
      orderId: 'order-1',
      productVariantId: 'variant-1',
      batchId: null,
      quantity: 2,
      unitPricePiasters: 1500,
      discountAmountPiasters: 0,
      taxAmountPiasters: 0,
      costSnapshotPiasters: 900,
      productName: 'حليب طازج ١ لتر',
      sku: 'MILK-1L',
      taxTreatment: 'exempt',
      taxExemptionCode: 'eg-exempt-01',
    });

    const order = Order.reconstitute(
      {
        id: 'order-1',
        companyId: 'company-1',
        branchId: 'branch-1',
        cashierId: 'user-1',
        cashierName: 'أحمد محمود',
        customerId: 'customer-1',
        customerName: 'شركة النيل للتجارة',
        clientTxnId: 'txn-1',
        shiftSessionId: null,
        status: 'completed',
        subtotalPiasters: 3000,
        discountTotalPiasters: 0,
        taxTotalPiasters: 0,
        grandTotalPiasters: 3000,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        invoiceNumber: 'INV-000042',
        invoiceKind: 'standard',
        buyer: {
          name: 'شركة النيل للتجارة',
          type: 'business',
          taxRegistrationNumber: '102010201',
          commercialRegisterNumber: '12345',
        },
      },
      [line],
      [
        Payment.create({
          orderId: 'order-1',
          tenderType: 'cash',
          amountPiasters: 3000,
          providerReference: null,
        }),
      ],
      [],
    );

    const repository = new MongoOrderRepository();
    await repository.save(order);

    const read = await repository.findById('order-1', 'company-1');
    expect(read).not.toBeNull();
    const storedLine = read!.lines[0]!;

    expect(storedLine.productName).toBe('حليب طازج ١ لتر');
    expect(storedLine.sku).toBe('MILK-1L');
    expect(storedLine.taxTreatment).toBe('exempt');
    expect(storedLine.taxExemptionCode).toBe('eg-exempt-01');
    expect(storedLine.quantity).toBe(2);

    expect(read!.cashierName).toBe('أحمد محمود');
    expect(read!.customerName).toBe('شركة النيل للتجارة');
    expect(read!.invoiceKind).toBe('standard');
    expect(read!.invoiceNumber).toBe('INV-000042');
    expect(read!.buyer?.taxRegistrationNumber).toBe('102010201');

    const db = await getMongoDb();
    await db.dropDatabase();
  });
});
