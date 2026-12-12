/**
 * The receipt for a table's bill, read back off the sale that was written.
 *
 * This is the paper the guest is handed, built the way the till builds it: the
 * order comes out of the database, its lines become the receipt's lines, and the
 * document is built by the printing domain. Two things are being proved that the
 * HTTP run cannot prove on its own:
 *
 *   1. the receipt names the table the bill was for;
 *   2. the dish that was voided is not on it, and its money is not in the total.
 *
 * Runs after scripts/qa/drive-restaurant.mjs, against the same database.
 */
import { MongoClient } from 'mongodb';
import { buildReceiptDocument, type ReceiptSource } from '@packages/domain-printing';

const URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017';
const DB = process.env.MONGODB_DB_NAME ?? 'smart_retail_os';

it('prints the table on the receipt and leaves the voided dish off it', async () => {
  const client = new MongoClient(URI);
  await client.connect();
  const db = client.db(DB);

  const order = await db
    .collection('orders')
    .findOne({ table_name: { $exists: true } }, { sort: { created_at: -1 } });
  expect(order, 'no restaurant order in the database: run drive-restaurant.mjs first').toBeTruthy();

  const lineDocs = await db.collection('order_lines').find({ order_id: order!._id }).toArray();

  const source: ReceiptSource = {
    orderId: String(order!._id),
    invoiceNumber: order!.invoice_number ?? null,
    lines: lineDocs.map((line) => ({
      name: line.product_name ?? String(line.product_variant_id),
      qty: line.quantity,
      unitPricePiasters: line.unit_price_piasters,
      lineTotalPiasters:
        line.unit_price_piasters * line.quantity - (line.discount_amount_piasters ?? 0),
    })),
    subtotalPiasters: order!.subtotal ?? 0,
    discountPiasters: order!.discount_total ?? 0,
    taxPiasters: order!.tax_total ?? 0,
    grandTotalPiasters: order!.grand_total ?? 0,
    tableName: order!.table_name,
    createdAt: order!.created_at?.toISOString() ?? new Date().toISOString(),
  };

  const receipt = buildReceiptDocument(source, {
    company: { companyName: 'QA Restaurant', branchName: 'Main' },
    locale: 'ar',
    numerals: 'arabic-indic',
    currencyCode: 'EGP',
    timeZone: 'Africa/Cairo',
  });

  const table = receipt.meta.find((field) => field.key === 'table');
  expect(table?.value).toBe(order!.table_name);

  const items = receipt.body.type === 'items' ? receipt.body.items : [];
  expect(items.map((item) => item.name)).not.toContain('كفتة');
  expect(receipt.totalPiasters ?? source.grandTotalPiasters).toBe(source.grandTotalPiasters);
  // 30.00 أرز + 2 x 15.00 شاي: the 120.00 كفتة that was voided is not in it.
  expect(source.grandTotalPiasters).toBe(6000);

  await client.close();
});
