/**
 * Drive: the buyer on a standard tax invoice, over the product's own HTTP API.
 *
 * Run against a bootstrapped QA tenant (scripts/qa/db-bootstrap + provision-tenants):
 *   npx vite-node scripts/qa/drive-buyer-invoice.ts
 *
 * It works the shop the way a person does — owner signs in, registers for VAT,
 * records a customer with a tax identity, sells — and then reads each sale back
 * from the stored order and renders the paper the customer would receive.
 */
import { writeFileSync } from 'node:fs';
import { buildInvoiceDocument, resolvePrintSettings } from '@packages/domain-printing';
import type { PrintLocale, ReceiptSource } from '@packages/domain-printing';
import { loadFontBytesNode, loadPrintFontNode } from '../../packages/infrastructure/printing/src/fonts/load-node';
import { renderPdf } from '../../packages/infrastructure/printing/src/render/pdf';

const BASE = process.env.QA_BASE ?? 'http://127.0.0.1:3001';
const SLUG = 'qa-grocery';

let failures = 0;
function record(step: string, ok: boolean, detail = ''): void {
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${step}${detail ? ` :: ${detail}` : ''}`);
}

async function call(
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-tenant-slug': SLUG };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 300) };
  }
  return { status: response.status, json };
}

function message(result: { status: number; json: any }): string {
  return `${result.status} ${result.json?.error?.message ?? result.json?.error?.code ?? ''}`;
}

const login = await call(null, 'POST', '/api/auth/login', {
  email: 'owner@grocery.qa',
  password: 'Owner@2026',
  deviceFingerprint: 'qa-buyer-owner',
  deviceType: 'desktop',
});
if (login.status >= 400) {
  console.log('LOGIN FAILED', message(login));
  process.exit(1);
}
const token: string = login.json.data.accessToken;
record('owner signs in', true);

const me = await call(token, 'GET', '/api/auth/me');
const branchId: string | null = login.json?.data?.user?.branchId ?? me.json?.data?.branchId ?? null;
record('the session names a branch', Boolean(branchId), branchId ?? 'none');

// The client's own tax setting, set the way the master sets it.
const vat = await call(token, 'PATCH', '/api/v1/settings', { key: 'tax.vatRegistered', value: true });
record('the shop is registered for VAT', vat.status < 400, vat.status < 400 ? '' : message(vat));
const market = await call(token, 'PATCH', '/api/v1/settings', { key: 'tenant.market', value: 'EG' });
record('the shop is taxed in Egypt', market.status < 400, market.status < 400 ? '' : message(market));

const warehouses = await call(token, 'GET', '/api/v1/warehouses');
const warehouseList = warehouses.json?.data?.items ?? warehouses.json?.data ?? [];
const warehouseId = warehouseList[0]?.id;
record('the shop has a warehouse', Boolean(warehouseId));

// Catalogue: a unit, a category, a product with a variant, and stock on the shelf.
const unit = await call(token, 'POST', '/api/v1/units', {
  name: { ar: 'قطعة', en: 'Piece' },
  abbreviation: 'pcs',
  isBaseUnit: true,
  conversionFactorToBase: 1,
});
const unitId = unit.json?.data?.id ?? null;
record('owner adds a unit', unit.status < 400 && Boolean(unitId), JSON.stringify(unit.json).slice(0, 200));
const category = await call(token, 'POST', '/api/v1/categories', { name: { ar: 'بقالة', en: 'Groceries' } });
const product = await call(token, 'POST', '/api/v1/products', {
  name: { ar: 'أرز ١ كجم', en: 'Rice 1kg' },
  sku: 'QA-BUYER-1',
  sellingPrice: 3500,
  costPrice: 2500,
  categoryId: category.json?.data?.id,
  baseUnitId: unitId,
});
const productId = product.json?.data?.id;
const variants = productId ? await call(token, 'GET', `/api/v1/products/${productId}/variants`) : null;
const variantList = variants?.json?.data?.items ?? variants?.json?.data ?? [];
const variantId = variantList[0]?.id ?? variantList[0]?.variantId ?? null;
record('the product has a variant', Boolean(variantId), productId ?? JSON.stringify(product.json).slice(0, 300));

const opening = await call(token, 'POST', '/api/v1/stock/adjustments', {
  warehouseId,
  productId,
  variantId,
  quantity: 50,
  reason: 'opening stock for the buyer drive',
});
record('stock is on the shelf', opening.status < 400, opening.status < 400 ? '' : message(opening));

const shift = await call(token, 'POST', '/api/v1/shifts', { branchId, openingCashPiasters: 50000 });
const shiftId = shift.json?.data?.id ?? shift.json?.data?.shiftSessionId ?? null;

// The customer, with the identity a standard tax invoice names.
const customer = await call(token, 'POST', '/api/v1/customers', {
  name: 'شركة النيل للتجارة',
  phone: '01000000009',
  taxIdentity: {
    type: 'business',
    taxRegistrationNumber: '102010201',
    commercialRegisterNumber: '12345',
    address: {
      countryCode: 'EG',
      governorate: 'الجيزة',
      city: 'الدقي',
      street: 'شارع نبيل الوقاد',
      buildingNumber: '17',
    },
  },
});
record('owner records a customer with a tax number', customer.status < 400, customer.status < 400 ? '' : message(customer));
const customerId = customer.json?.data?.id;

// A second customer with no tax identity at all.
const bare = await call(token, 'POST', '/api/v1/customers', { name: 'عميل بدون رقم ضريبي', phone: '01000000010' });
const bareCustomerId = bare.json?.data?.id;

const line = {
  productId,
  productVariantId: variantId,
  quantity: 1,
  unitPricePiasters: 3500,
  taxAmountPiasters: 490,
  costSnapshotPiasters: 2500,
};
const saleBase = {
  branchId,
  shiftSessionId: shiftId,
  lines: [line],
  payments: [{ tenderType: 'cash', amountPiasters: 3990 }],
};

const standard = await call(token, 'POST', '/api/v1/orders', {
  ...saleBase,
  clientTxnId: 'qa-buyer-standard-1',
  customerId,
  invoiceKind: 'standard',
});
record('a standard tax invoice to the business is issued', standard.status < 400, standard.status < 400 ? '' : message(standard));
const standardOrderId = standard.json?.data?.id;

const refused = await call(token, 'POST', '/api/v1/orders', {
  ...saleBase,
  clientTxnId: 'qa-buyer-refused-1',
  customerId: bareCustomerId,
  invoiceKind: 'standard',
});
record(
  'a standard invoice to a customer with no tax identity is refused',
  refused.status === 422 && refused.json?.error?.code === 'BUYER_IDENTITY_INCOMPLETE',
  message(refused),
);

const simplified = await call(token, 'POST', '/api/v1/orders', {
  ...saleBase,
  clientTxnId: 'qa-buyer-simplified-1',
});
record('a simplified sale with no buyer is issued', simplified.status < 400, simplified.status < 400 ? '' : message(simplified));
const simplifiedOrderId = simplified.json?.data?.id;

// Read each sale back from the stored order, which is what a reprint does.
const readBack = async (id: string | undefined) => {
  const orders = await call(token, 'GET', '/api/v1/orders');
  const list = orders.json?.data?.items ?? orders.json?.data ?? [];
  return Array.isArray(list) ? list.find((o: any) => o.id === id) : null;
};
const storedStandard = await readBack(standardOrderId);
const storedSimplified = await readBack(simplifiedOrderId);
record(
  'the stored standard sale carries its kind and its buyer',
  storedStandard?.invoiceKind === 'standard' && storedStandard?.buyer?.taxRegistrationNumber === '102010201',
  JSON.stringify({ kind: storedStandard?.invoiceKind, buyer: storedStandard?.buyer?.name }),
);
record(
  'the stored simplified sale carries no buyer',
  storedSimplified?.invoiceKind === 'simplified' && !storedSimplified?.buyer,
  JSON.stringify({ kind: storedSimplified?.invoiceKind, buyer: storedSimplified?.buyer ?? null }),
);

// The paper each customer would be handed, rendered from the stored order.
function sourceFrom(order: any): ReceiptSource {
  return {
    orderId: order.invoiceNumber ?? order.id,
    lines: order.lines.map((l: any) => ({
      name: l.productName,
      qty: l.quantity,
      unitPricePiasters: l.unitPricePiasters,
      lineTotalPiasters: l.lineTotalPiasters,
    })),
    subtotalPiasters: order.subtotalPiasters,
    taxPiasters: order.taxTotalPiasters,
    grandTotalPiasters: order.grandTotalPiasters,
    cashierId: order.cashierName ?? undefined,
    customerName: order.buyer?.name ?? order.customerName ?? undefined,
    invoiceKind: order.invoiceKind,
    buyer: order.buyer,
    payments: [{ methodLabel: 'نقدي', amountPiasters: order.grandTotalPiasters }],
    createdAt: order.createdAt,
  };
}

const tenant = { licensedName: 'متجر الشرق', vatNumber: '310123456700003', eInvoicingEnabled: true };
const fontBytes = await loadFontBytesNode('regular');
const boldFontBytes = await loadFontBytesNode('bold');
const font = await loadPrintFontNode('regular');
const boldFont = await loadPrintFontNode('bold');
const settings = resolvePrintSettings('invoice-a4');

for (const [name, order] of [['standard', storedStandard], ['simplified', storedSimplified]] as const) {
  if (!order) continue;
  for (const locale of ['ar', 'en'] as const satisfies readonly PrintLocale[]) {
    const document = buildInvoiceDocument(sourceFrom(order), {
        company: {
          companyName: 'متجر الشرق',
          branchName: 'فرع المعادي',
          branchAddress: '١٢ شارع ٩، المعادي، القاهرة',
          taxRegistrationNumber: tenant.vatNumber,
        },
        locale,
        numerals: locale === 'ar' ? 'arabic-indic' : 'latin',
        currencyCode: locale === 'ar' ? 'ج.م' : 'EGP',
        timeZone: 'Africa/Cairo',
        eInvoicingEnabled: true,
      }, 'A4');
    writeFileSync(`/tmp/http-${name}-${locale}.pdf`, renderPdf(document, { settings, font, boldFont }).bytes);
    const buyerRows = document.meta.filter((field) => field.key?.startsWith('buyer-'));
    console.log(`paper ${name}/${locale}: ${buyerRows.length} buyer rows :: ${buyerRows.map((r) => `${r.label}=${r.value}`).join(' | ')}`);
  }
}

console.log(failures === 0 ? 'DRIVE OK' : `DRIVE FAILURES: ${failures}`);
