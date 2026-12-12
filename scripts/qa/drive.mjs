/**
 * The QA loop's driver: it works a shop the way a person does, over the product's
 * own HTTP API, and records what each step produced.
 *
 * Usage: node scripts/qa/drive.mjs <businessType>
 *
 * Every step is recorded as ok / failed with the server's own message, so the
 * output is the defect list rather than a pass/fail summary.
 */
const BASE = process.env.QA_BASE ?? 'http://127.0.0.1:3001';

const log = [];
let failures = 0;

function record(step, status, detail) {
  log.push({ step, status, detail });
  const mark = status === 'ok' ? 'ok  ' : status === 'skip' ? 'skip' : 'FAIL';
  if (status === 'failed') failures += 1;
  console.log(`${mark} ${step}${detail ? ` :: ${detail}` : ''}`);
}

async function call(token, slug, method, path, body) {
  const headers = { 'content-type': 'application/json', 'x-tenant-slug': slug };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 400) };
  }
  return { status: response.status, json };
}

/** The message a caller would see, which is what the defect list quotes. */
function message(result) {
  const j = result.json;
  if (!j) return `HTTP ${result.status}`;
  if (typeof j.error === 'string') return `${result.status} ${j.error}`;
  if (j.error && typeof j.error === 'object') {
    return `${result.status} ${j.error.message ?? JSON.stringify(j.error).slice(0, 300)}`;
  }
  if (typeof j.message === 'string') return `${result.status} ${j.message}`;
  return `${result.status}`;
}

async function step(name, fn, { optional = false } = {}) {
  try {
    const value = await fn();
    if (value && value.__skip) {
      record(name, 'skip', value.__skip);
      return null;
    }
    record(name, 'ok', value && value.__note ? value.__note : '');
    return value;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    record(name, optional ? 'skip' : 'failed', detail);
    return null;
  }
}

async function must(promise, label) {
  const result = await promise;
  if (result.status >= 400) throw new Error(`${label}: ${message(result)}`);
  return result.json?.data ?? result.json;
}

async function main() {
  const type = process.argv[2] ?? 'grocery';
  const slug = `qa-${type}`;

  const login = await call(null, slug, 'POST', '/api/auth/login', {
    email: `owner@${type}.qa`,
    password: 'Owner@2026',
    deviceFingerprint: `qa-${type}-owner`,
    deviceType: 'desktop',
  });
  if (login.status >= 400) {
    record('owner signs in', 'failed', message(login));
    return finish(type);
  }
  const token = login.json.data.accessToken;
  record('owner signs in', 'ok');

  const me = await call(token, slug, 'GET', '/api/auth/me');
  const branchRoles = me.json?.data?.branchRoles ?? [];
  const branchId = login.json?.data?.user?.branchId ?? me.json?.data?.branchId ?? null;
  record(
    'owner reads own session',
    me.status < 400 ? 'ok' : 'failed',
    me.status < 400 ? `${branchRoles.length} permissions, branch ${branchId ?? 'MISSING'}` : message(me),
  );
  record('the session names the branch to work in', branchId ? 'ok' : 'failed', branchId ? '' : 'no branchId in login or /auth/me');

  const profile = await call(token, slug, 'GET', '/api/v1/company-profile');
  record('owner opens the company profile', profile.status < 400 ? 'ok' : 'failed', profile.status < 400 ? '' : message(profile));

  const warehouses = await call(token, slug, 'GET', '/api/v1/warehouses');
  const warehouseList = warehouses.json?.data?.items ?? warehouses.json?.data ?? [];
  record(
    'warehouses exist for the shop',
    Array.isArray(warehouseList) && warehouseList.length > 0 ? 'ok' : 'failed',
    Array.isArray(warehouseList) ? `${warehouseList.length} warehouse(s)` : message(warehouses),
  );

  // ── the chart of accounts ───────────────────────────────────────────────────
  const chart = await call(token, slug, 'GET', '/api/v1/accounting/chart');
  const chartAccounts = chart.json?.data?.accounts ?? chart.json?.data ?? [];
  record(
    'owner opens the chart of accounts',
    chart.status < 400 ? 'ok' : 'failed',
    chart.status < 400 ? `${Array.isArray(chartAccounts) ? chartAccounts.length : '?'} accounts` : message(chart),
  );

  if (!Array.isArray(chartAccounts) || chartAccounts.length === 0) {
    const seeded = await call(token, slug, 'POST', '/api/v1/accounting/chart/seed', { branchId });
    record('owner seeds the chart of accounts', seeded.status < 400 ? 'ok' : 'failed', seeded.status < 400 ? '' : message(seeded));
  }

  // ── units, without which nothing can be bought or sold ────────────────────
  const units = [];
  for (const unit of [
    { name: { ar: 'قطعة', en: 'Piece' }, abbreviation: 'pcs', isBaseUnit: true, conversionFactorToBase: 1 },
    { name: { ar: 'كيلو', en: 'Kilogram' }, abbreviation: 'kg', isBaseUnit: true, conversionFactorToBase: 1 },
    { name: { ar: 'كرتونة', en: 'Box' }, abbreviation: 'box', isBaseUnit: false, conversionFactorToBase: 12 },
  ]) {
    const created = await call(token, slug, 'POST', '/api/v1/units', unit);
    const stored = created.json?.data ?? null;
    record(
      `owner adds the unit ${unit.abbreviation}`,
      created.status < 400 ? 'ok' : 'failed',
      created.status < 400 ? `stored as ${JSON.stringify(stored?.name ?? stored?.unitName)}` : message(created),
    );
    if (stored) units.push(stored);
  }
  const unitId = units[0]?.id ?? null;

  // ── the shop's catalogue ───────────────────────────────────────────────────
  const category = await call(token, slug, 'POST', '/api/v1/categories', {
    name: { ar: 'بقالة', en: 'Groceries' },
  });
  const categoryId = category.json?.data?.id ?? null;
  record('owner adds a category', category.status < 400 ? 'ok' : 'failed', category.status < 400 ? '' : message(category));

  const productBody = {
    name: { ar: 'أرز ١ كجم', en: 'Rice 1kg' },
    sku: `QA-${type.toUpperCase()}-1`,
    sellingPrice: 3500,
    costPrice: 2500,
    categoryId,
    baseUnitId: unitId,
  };
  const product = await call(token, slug, 'POST', '/api/v1/products', productBody);
  const productData = product.json?.data ?? null;
  record('owner adds a product', product.status < 400 ? 'ok' : 'failed', product.status < 400 ? '' : message(product));

  const productId = productData?.id ?? null;
  const variants = productId ? await call(token, slug, 'GET', `/api/v1/products/${productId}/variants`) : null;
  const variantList = variants?.json?.data?.items ?? variants?.json?.data ?? [];
  const variantId = Array.isArray(variantList) && variantList[0] ? (variantList[0].id ?? variantList[0].variantId) : null;
  record(
    'the product has a variant to sell',
    variantId ? 'ok' : 'failed',
    variantId ? '' : variants ? message(variants) : 'no product',
  );

  // Batch-tracked products, the way a pharmacy needs them.
  const batchProduct = await call(token, slug, 'POST', '/api/v1/products', {
    name: { ar: 'دواء بالتاريخ', en: 'Batch item' },
    sku: `QA-${type.toUpperCase()}-B`,
    sellingPrice: 1500,
    costPrice: 1000,
    requiresBatchTracking: true,
    productType: 'batch',
  });
  const batchStored = batchProduct.json?.data ?? null;
  record(
    'a product can be created as batch-tracked',
    batchStored && (batchStored.requiresBatchTracking === true || batchStored.productType === 'batch') ? 'ok' : 'failed',
    batchProduct.status >= 400
      ? message(batchProduct)
      : `stored requiresBatchTracking=${String(batchStored?.requiresBatchTracking)} productType=${String(batchStored?.productType)}`,
  );

  const serializedProduct = await call(token, slug, 'POST', '/api/v1/products', {
    name: { ar: 'موبايل', en: 'Serialized item' },
    sku: `QA-${type.toUpperCase()}-S`,
    sellingPrice: 900000,
    costPrice: 800000,
    isSerialized: true,
  });
  const serializedStored = serializedProduct.json?.data ?? null;
  record(
    'a product can be created as serialized',
    serializedStored && serializedStored.isSerialized === true ? 'ok' : 'failed',
    serializedProduct.status >= 400
      ? message(serializedProduct)
      : `stored isSerialized=${String(serializedStored?.isSerialized)}`,
  );

  // ── buying stock ───────────────────────────────────────────────────────────
  const supplier = await call(token, slug, 'POST', '/api/v1/suppliers', {
    name: { ar: 'مورد القاهرة', en: 'Cairo supplier' },
    phone: '01000000000',
    paymentTermsDays: 30,
  });
  const supplierId = supplier.json?.data?.id ?? null;
  record('owner adds a supplier', supplier.status < 400 ? 'ok' : 'failed', supplier.status < 400 ? '' : message(supplier));

  if (supplierId && variantId) {
    const po = await call(token, slug, 'POST', '/api/v1/purchase-orders', {
      branchId,
      supplierId,
      expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      lines: [
        {
          productId,
          variantId,
          unitId,
          orderedQuantity: 24,
          unitPricePiasters: 2500,
        },
      ],
    });
    const poId = po.json?.data?.id ?? null;
    record('accountant raises a purchase order', po.status < 400 ? 'ok' : 'failed', po.status < 400 ? '' : message(po));

    if (poId) {
      const submit = await call(token, slug, 'POST', `/api/v1/purchase-orders/${poId}/submit`, {});
      record('accountant submits the purchase order', submit.status < 400 ? 'ok' : 'failed', submit.status < 400 ? '' : message(submit));

      const approve = await call(token, slug, 'POST', `/api/v1/purchase-orders/${poId}/approve`, {});
      record('accountant approves the purchase order', approve.status < 400 ? 'ok' : 'failed', approve.status < 400 ? '' : message(approve));

      const receive = await call(token, slug, 'POST', `/api/v1/purchase-orders/${poId}/receive`, {
        lines: [
          {
            lineId: po.json?.data?.lines?.[0]?.id,
            warehouseId: warehouseList[0]?.id,
            receivedQuantity: 24,
          },
        ],
      });
      record('storekeeper receives the goods', receive.status < 400 ? 'ok' : 'failed', receive.status < 400 ? '' : message(receive));

      const invoice = await call(token, slug, 'POST', `/api/v1/purchase-orders/${poId}/invoice`, {
        supplierId,
        invoiceNumber: 'SUP-1',
        invoiceDate: new Date().toISOString().slice(0, 10),
        totalAmountPiasters: 60000,
        taxAmountPiasters: 0,
      });
      record('accountant records the supplier invoice', invoice.status < 400 ? 'ok' : 'failed', invoice.status < 400 ? '' : message(invoice));
    }
  }

  // ── opening stock ──────────────────────────────────────────────────────────
  // A shop that already has stock on its shelves starts with an opening balance
  // rather than a purchase order, so the till can be driven even while buying is
  // blocked upstream.
  if (productId) {
    const opening = await call(token, slug, 'POST', '/api/v1/stock/adjustments', {
      warehouseId: warehouseList[0]?.id,
      productId,
      variantId,
      quantity: 20,
      reason: 'opening stock for the QA run',
    });
    record('owner records the opening stock', opening.status < 400 ? 'ok' : 'failed', opening.status < 400 ? '' : message(opening));
  }

  // ── the till ───────────────────────────────────────────────────────────────
  const shift = await call(token, slug, 'POST', '/api/v1/shifts', { branchId, openingCashPiasters: 50000 });
  const shiftId = shift.json?.data?.id ?? shift.json?.data?.shiftSessionId ?? null;
  record('cashier opens a shift', shift.status < 400 ? 'ok' : 'failed', shift.status < 400 ? '' : message(shift));

  let order = null;
  if (variantId) {
    const sale = await call(token, slug, 'POST', '/api/v1/orders', {
      branchId,
      clientTxnId: `qa-${type}-sale-1`,
      shiftSessionId: shiftId,
      lines: [
        {
          productId,
          productVariantId: variantId,
          quantity: 2,
          unitPricePiasters: 3500,
          taxAmountPiasters: 0,
          costSnapshotPiasters: 2500,
        },
      ],
      payments: [{ tenderType: 'cash', amountPiasters: 7000 }],
    });
    order = sale.json?.data ?? null;
    record('cashier sells two units for cash', sale.status < 400 ? 'ok' : 'failed', sale.status < 400 ? `total ${order?.totalPiasters ?? order?.total ?? '?'}` : message(sale));
  }

  if (order) {
    const orderId = order.id ?? order.orderId;
    const returnBody = {
      reason: 'customer changed their mind',
      refundMethod: 'cash',
      lines: [{ orderLineId: order.lines?.[0]?.id, returnQuantity: 1 }],
    };
    const ret = await call(token, slug, 'POST', `/api/v1/orders/${orderId}/returns`, returnBody);
    record('cashier takes one unit back', ret.status < 400 ? 'ok' : 'failed', ret.status < 400 ? '' : message(ret));
  }

  // ── the rest of a shop's day ───────────────────────────────────────────────
  if (variantId && shiftId) {
    // A sale rung by mistake, voided before it is paid out of the drawer. It has
    // to be its own sale: an order that already carries a return cannot be voided.
    const mistake = await call(token, slug, 'POST', '/api/v1/orders', {
      branchId,
      clientTxnId: `qa-${type}-sale-void`,
      shiftSessionId: shiftId,
      lines: [
        {
          productId,
          productVariantId: variantId,
          quantity: 1,
          unitPricePiasters: 3500,
          taxAmountPiasters: 0,
          costSnapshotPiasters: 2500,
        },
      ],
      payments: [{ tenderType: 'cash', amountPiasters: 3500 }],
    });
    const mistakeId = mistake.json?.data?.id ?? mistake.json?.data?.orderId;
    const voided = mistakeId
      ? await call(token, slug, 'POST', `/api/v1/orders/${mistakeId}/void`, {
          reason: 'cashier rang the wrong customer',
          currentShiftSessionId: shiftId,
        })
      : null;
    record('manager voids a sale', voided && voided.status < 400 ? 'ok' : 'failed', voided ? (voided.status < 400 ? '' : message(voided)) : message(mistake));
  }

  const discount = await call(token, slug, 'POST', '/api/v1/discount-rules', {
    name: 'عشرة بالمئة',
    type: 'cart',
    ruleJson: { type: 'cart', discountType: 'percentage', amount: 10, minimumTotal: 1000 },
  });
  record('owner sets a cart discount', discount.status < 400 ? 'ok' : 'failed', discount.status < 400 ? '' : message(discount));

  if (variantId && shiftId) {
    const discounted = await call(token, slug, 'POST', '/api/v1/orders', {
      branchId,
      clientTxnId: `qa-${type}-sale-discount`,
      shiftSessionId: shiftId,
      discountRuleIds: discount.json?.data?.id ? [discount.json.data.id] : [],
      lines: [
        {
          productId,
          productVariantId: variantId,
          quantity: 1,
          unitPricePiasters: 3500,
          taxAmountPiasters: 0,
          costSnapshotPiasters: 2500,
        },
      ],
      payments: [{ tenderType: 'cash', amountPiasters: 3500 }],
    });
    const body = discounted.json?.data ?? null;
    record(
      'cashier sells with the shop discount',
      discounted.status < 400 ? 'ok' : 'failed',
      discounted.status < 400
        ? `total=${String(body?.totalPiasters ?? body?.total ?? '?')} discount=${String(body?.discountTotalPiasters ?? body?.discountPiasters ?? '?')}`
        : message(discounted),
    );
  }

  const shiftCash = await call(token, slug, 'GET', `/api/v1/accounting/reports/shift-cash?branchId=${branchId}&openingFloatPiasters=50000`);
  record(
    'accountant reads the shift cash report',
    shiftCash.status < 400 ? 'ok' : 'failed',
    shiftCash.status < 400 ? '' : message(shiftCash),
  );

  const receiptSettings = await call(token, slug, 'GET', '/api/v1/settings/receipt');
  record(
    'owner reads the receipt settings',
    receiptSettings.status < 400 ? 'ok' : 'failed',
    receiptSettings.status < 400 ? '' : message(receiptSettings),
  );

  const close = shiftId
    ? await call(token, slug, 'POST', '/api/v1/shifts/current/close', {
        shiftSessionId: shiftId,
        closingCashPiasters: 53500,
      })
    : null;
  record('cashier closes the shift', close && close.status < 400 ? 'ok' : 'failed', close ? (close.status < 400 ? '' : message(close)) : 'no shift');

  // ── the accountant ─────────────────────────────────────────────────────────
  const trial = await call(token, slug, 'GET', '/api/v1/accounting/reports/trial-balance');
  const trialData = trial.json?.data ?? null;
  record(
    'accountant reads the trial balance',
    trial.status < 400 ? 'ok' : 'failed',
    trial.status < 400 ? `debit=${trialData?.totalDebitPiasters ?? trialData?.totalDebit ?? '?'} credit=${trialData?.totalCreditPiasters ?? trialData?.totalCredit ?? '?'} balanced=${String(trialData?.balanced)}` : message(trial),
  );

  for (const path of ['/api/v1/reports/daily-sales', '/api/v1/reports/pnl', '/api/v1/reports/inventory-valuation', '/api/v1/reports/tax']) {
    const report = await call(token, slug, 'GET', path);
    record(`owner reads ${path.split('/').pop()}`, report.status < 400 ? 'ok' : 'failed', report.status < 400 ? '' : message(report));
  }

  finish(type, log);
}

function finish(type, entries = log) {
  const summary = { type, at: new Date().toISOString(), failures, steps: entries };
  console.log(`\n=== ${type}: ${entries.length} steps, ${failures} failed`);
  return summary;
}

main().catch((error) => {
  console.error('DRIVER CRASHED', error);
  process.exitCode = 1;
});
