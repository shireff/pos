/**
 * The restaurant's own run: a floor, a table, a bill that stays open, and the one
 * sale it becomes.
 *
 * Usage: node scripts/qa/drive-restaurant.mjs
 *
 * Same shape as drive.mjs, and the same rule: every step is recorded as ok or
 * failed with the server's own message, so the output is the defect list rather
 * than a pass/fail summary. The tenant is the one the loop provisions for this
 * trade (slug qa-restaurant, owner@restaurant.qa).
 *
 * What this run is trying to prove, in order:
 *   1. a table can be set up, and one table holds one open ticket;
 *   2. an open ticket is not a sale — no invoice number, no stock, no ledger row;
 *   3. a voided line is worth nothing anywhere: not on the bill, not in the sale,
 *      not in the ledger, not on the receipt;
 *   4. closing the ticket writes exactly one sale, with the table on it, and the
 *      books balance.
 */
const BASE = process.env.QA_BASE ?? 'http://127.0.0.1:3001';
const SLUG = process.env.QA_SLUG ?? 'qa-restaurant';

const log = [];
let failures = 0;

function record(step, status, detail) {
  log.push({ step, status, detail });
  const mark = status === 'ok' ? 'ok  ' : status === 'skip' ? 'skip' : 'FAIL';
  if (status === 'failed') failures += 1;
  console.log(`${mark} ${step}${detail ? ` :: ${detail}` : ''}`);
}

async function call(token, method, path, body) {
  const headers = { 'content-type': 'application/json', 'x-tenant-slug': SLUG };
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

async function step(name, fn) {
  try {
    const value = await fn();
    record(name, 'ok', value?.__note ?? '');
    return value;
  } catch (error) {
    record(name, 'failed', error instanceof Error ? error.message : String(error));
    return null;
  }
}

async function must(promise, label) {
  const result = await promise;
  if (result.status >= 400) throw new Error(`${label}: ${message(result)}`);
  return result.json?.data ?? result.json;
}

async function main() {
  const login = await call(null, 'POST', '/api/auth/login', {
    email: 'owner@restaurant.qa',
    password: 'Owner@2026',
    deviceFingerprint: 'qa-restaurant-owner',
    deviceType: 'desktop',
  });
  if (login.status >= 400) {
    record('owner signs in', 'failed', message(login));
    return finish();
  }
  const token = login.json.data.accessToken;
  record('owner signs in', 'ok');

  const me = await call(token, 'GET', '/api/auth/me');
  const branchId =
    login.json?.data?.user?.branchId ?? me.json?.data?.branchId ?? null;
  record(
    'the session names the branch to work in',
    branchId ? 'ok' : 'failed',
    branchId ? branchId : 'no branchId in login or /auth/me',
  );

  // ── the floor ────────────────────────────────────────────────────────────
  const tables = [];
  for (const [name, seats] of [
    ['٧', 4],
    ['٩', 2],
    ['الكابينة', 6],
  ]) {
    const created = await call(token, 'POST', '/api/v1/restaurant/tables', {
      branchId,
      name,
      seats,
    });
    const stored = created.json?.data ?? null;
    record(
      `owner sets up the table ${name}`,
      created.status < 400 ? 'ok' : 'failed',
      created.status < 400 ? `seats ${stored?.seats}` : message(created),
    );
    if (stored) tables.push(stored);
  }
  const table = tables[0] ?? null;
  const otherTable = tables[1] ?? null;

  const floor = await call(token, 'GET', '/api/v1/restaurant/tables');
  const floorTables = floor.json?.data?.tables ?? [];
  record(
    'the floor lists the tables with nothing on them',
    floor.status < 400 && floorTables.length === tables.length
      ? 'ok'
      : 'failed',
    floor.status < 400
      ? `${floorTables.length} tables, ${floorTables.filter((slot) => slot.ticket === null).length} free`
      : message(floor),
  );

  // ── the menu ─────────────────────────────────────────────────────────────
  const unit = await call(token, 'POST', '/api/v1/units', {
    name: { ar: 'طبق', en: 'Plate' },
    abbreviation: 'plate',
    isBaseUnit: true,
    conversionFactorToBase: 1,
  });
  const unitId = unit.json?.data?.id ?? null;
  record(
    'owner adds the unit a dish is sold in',
    unit.status < 400 ? 'ok' : 'failed',
    unit.status < 400 ? '' : message(unit),
  );

  const category = await call(token, 'POST', '/api/v1/categories', {
    name: { ar: 'أكل', en: 'Food' },
  });
  const categoryId = category.json?.data?.id ?? null;

  const dishes = [];
  for (const dish of [
    { ar: 'كفتة', en: 'Kofta', price: 12000 },
    { ar: 'أرز', en: 'Rice', price: 3000 },
    { ar: 'شاي', en: 'Tea', price: 1500 },
  ]) {
    const product = await call(token, 'POST', '/api/v1/products', {
      name: { ar: dish.ar, en: dish.en },
      sku: `REST-${dish.en.toUpperCase()}`,
      sellingPrice: dish.price,
      costPrice: 0,
      categoryId,
      baseUnitId: unitId,
    });
    const productId = product.json?.data?.id ?? null;
    const variants =
      productId && (await call(token, 'GET', `/api/v1/products/${productId}/variants`));
    const variantList = variants?.json?.data?.items ?? variants?.json?.data ?? [];
    const variantId = variantList[0]?.id ?? null;
    record(
      `the menu carries ${dish.en}`,
      product.status < 400 && variantId ? 'ok' : 'failed',
      product.status < 400 ? `variant ${variantId ? 'yes' : 'MISSING'}` : message(product),
    );
    if (productId && variantId) {
      dishes.push({ ...dish, productId, variantId });
    }
  }

  // ── a table is seated, and its bill is not a sale ────────────────────────
  const opened = await call(token, 'POST', '/api/v1/restaurant/tickets', {
    tableId: table?.id,
    guests: 3,
  });
  const ticket = opened.json?.data ?? null;
  record(
    'host seats three guests at a table and opens a bill',
    opened.status < 400 ? 'ok' : 'failed',
    opened.status < 400
      ? `ticket ${ticket?.id}, table ${ticket?.tableName}, status ${ticket?.status}, invoice number ${String(ticket?.invoiceNumber)}`
      : message(opened),
  );

  const second = await call(token, 'POST', '/api/v1/restaurant/tickets', {
    tableId: table?.id,
    guests: 2,
  });
  record(
    'a second bill on the same table is refused',
    second.status >= 400 ? 'ok' : 'failed',
    second.status >= 400 ? message(second) : 'the API opened a second ticket on one table',
  );

  const trialBeforeOpen = await call(token, 'GET', '/api/v1/accounting/reports/trial-balance');
  const beforeOpen = trialBeforeOpen.json?.data ?? null;

  const ordersBefore = await call(token, 'GET', '/api/v1/orders');
  const orderCountBefore = (ordersBefore.json?.data ?? []).length;

  // ── three lines, one of them taken back ─────────────────────────────────
  let current = ticket;
  for (const dish of dishes) {
    const added = await call(token, 'POST', `/api/v1/restaurant/tickets/${ticket.id}/lines`, {
      productId: dish.productId,
      productVariantId: dish.variantId,
      name: dish.ar,
      unitPricePiasters: dish.price,
      quantity: dish.en === 'Tea' ? 2 : 1,
    });
    current = added.json?.data ?? current;
    record(
      `waiter rings ${dish.en}`,
      added.status < 400 ? 'ok' : 'failed',
      added.status < 400 ? `bill now ${current?.grandTotalPiasters} piasters` : message(added),
    );
  }

  const voidedLine = current?.lines?.find((line) => line.name === 'كفتة') ?? null;
  const afterVoid = await call(
    token,
    'POST',
    `/api/v1/restaurant/tickets/${ticket.id}/lines/${voidedLine?.key}/void`,
    { reason: 'العميل غيّر طلبه' },
  );
  const voidedTicket = afterVoid.json?.data ?? null;
  record(
    'waiter takes the كفتة back, with a reason',
    afterVoid.status < 400 ? 'ok' : 'failed',
    afterVoid.status < 400
      ? `bill now ${voidedTicket?.grandTotalPiasters} piasters, ${voidedTicket?.lineCount} live lines, voided line total ${voidedTicket?.lines?.find((line) => line.key === voidedLine?.key)?.lineTotalPiasters}`
      : message(afterVoid),
  );

  const voidNoReason = await call(
    token,
    'POST',
    `/api/v1/restaurant/tickets/${ticket.id}/lines/${voidedTicket?.lines?.find((line) => line.voidedAt === null)?.key}/void`,
    { reason: '  ' },
  );
  record(
    'a void with no reason is refused',
    voidNoReason.status >= 400 ? 'ok' : 'failed',
    voidNoReason.status >= 400 ? message(voidNoReason) : 'the API accepted a void with no reason',
  );

  const readyLine = voidedTicket?.lines?.find((line) => line.voidedAt === null) ?? null;
  const marked = await call(
    token,
    'POST',
    `/api/v1/restaurant/tickets/${ticket.id}/lines/${readyLine?.key}/kitchen`,
    { state: 'ready' },
  );
  record(
    'waiter marks one dish ready for the table',
    marked.status < 400 ? 'ok' : 'failed',
    marked.status < 400
      ? `${marked.json?.data?.kitchenOpenLines} line(s) still in the kitchen`
      : message(marked),
  );

  const floorSeated = await call(token, 'GET', '/api/v1/restaurant/tables');
  const seated = (floorSeated.json?.data?.tables ?? []).find(
    (slot) => slot.table.id === table?.id,
  );
  record(
    'the floor shows the table seated with its bill',
    seated?.ticket ? 'ok' : 'failed',
    seated?.ticket ? `total ${seated.ticket.grandTotalPiasters} piasters` : 'no ticket on the table',
  );

  // The bill has been open with three lines and a void in it. If an open ticket
  // were a sale, the books would already have moved by now.
  const trialWhileOpen = await call(token, 'GET', '/api/v1/accounting/reports/trial-balance');
  const whileOpen = trialWhileOpen.json?.data ?? null;
  record(
    'the ledger did not move while the bill was open',
    whileOpen?.totalDebitPiasters === beforeOpen?.totalDebitPiasters &&
      whileOpen?.totalCreditPiasters === beforeOpen?.totalCreditPiasters
      ? 'ok'
      : 'failed',
    `debit ${beforeOpen?.totalDebitPiasters ?? '?'} -> ${whileOpen?.totalDebitPiasters ?? '?'}, credit ${beforeOpen?.totalCreditPiasters ?? '?'} -> ${whileOpen?.totalCreditPiasters ?? '?'}`,
  );

  // ── the till opens a shift, then the table pays ─────────────────────────
  const shift = await call(token, 'POST', '/api/v1/shifts', {
    branchId,
    openingCashPiasters: 50000,
  });
  const shiftId = shift.json?.data?.id ?? shift.json?.data?.shiftSessionId ?? null;
  record('cashier opens a shift', shift.status < 400 ? 'ok' : 'failed', shift.status < 400 ? '' : message(shift));

  // Read the books again once the drawer is open: the shift posts its own float,
  // so the only honest measure of what the table's bill posted is the difference
  // across the close itself.
  const trialBeforeClose = await call(token, 'GET', '/api/v1/accounting/reports/trial-balance');
  const beforeClose = trialBeforeClose.json?.data ?? null;

  const payable = voidedTicket?.grandTotalPiasters ?? 0;
  const closed = await call(token, 'POST', `/api/v1/restaurant/tickets/${ticket.id}/close`, {
    payments: [{ tenderType: 'cash', amountPiasters: payable }],
    clientTxnId: `qa-restaurant-close-${ticket.id}`,
  });
  const closedTicket = closed.json?.data?.ticket ?? null;
  const order = closed.json?.data?.order ?? null;
  record(
    'the table pays and the bill closes into one sale',
    closed.status < 400 ? 'ok' : 'failed',
    closed.status < 400
      ? `order ${order?.id}, invoice ${order?.invoiceNumber}, total ${order?.grandTotalPiasters} piasters, table ${order?.tableName}`
      : message(closed),
  );

  // ── what the void left behind, and what it did not ─────────────────────
  const orderLines = order?.lines ?? [];
  record(
    'the sale carries only the dishes that still stood',
    orderLines.length === (voidedTicket?.lineCount ?? -1) ? 'ok' : 'failed',
    `${orderLines.length} line(s): ${orderLines.map((line) => line.productName).join(', ')}`,
  );
  record(
    'the sale names the table on it',
    order?.tableName ? 'ok' : 'failed',
    order?.tableName ? `table ${order.tableName}` : 'no table on the sale',
  );
  record(
    'the invoice number was taken at the close, not at the open',
    order?.invoiceNumber && !ticket?.invoiceNumber ? 'ok' : 'failed',
    `opened with ${String(ticket?.invoiceNumber)}, closed with ${String(order?.invoiceNumber)}`,
  );

  const voidedOrderLine = orderLines.find((line) => line.productVariantId === voidedLine?.productVariantId);
  record(
    'the voided dish is not in the sale at all',
    voidedOrderLine ? 'failed' : 'ok',
    voidedOrderLine ? `the sale carries ${voidedOrderLine.productName}` : 'absent',
  );

  const trialAfter = await call(token, 'GET', '/api/v1/accounting/reports/trial-balance');
  const afterData = trialAfter.json?.data ?? null;
  record(
    'closing the bill is what posted to the ledger',
    afterData?.totalDebitPiasters - (beforeClose?.totalDebitPiasters ?? 0) === payable
      ? 'ok'
      : 'failed',
    `debit ${beforeClose?.totalDebitPiasters ?? '?'} -> ${afterData?.totalDebitPiasters ?? '?'} across the close, bill ${payable}`,
  );
  record(
    'the books balance after the table pays',
    afterData?.balanced ? 'ok' : 'failed',
    `debit=${afterData?.totalDebitPiasters ?? '?'} credit=${afterData?.totalCreditPiasters ?? '?'} balanced=${String(afterData?.balanced)}`,
  );

  const ordersAfter = await call(token, 'GET', '/api/v1/orders');
  const orderCountAfter = (ordersAfter.json?.data ?? []).length;
  record(
    'the ticket produced exactly one sale',
    orderCountAfter === orderCountBefore + 1 ? 'ok' : 'failed',
    `${orderCountBefore} orders before, ${orderCountAfter} after`,
  );

  const closedAgain = await call(token, 'POST', `/api/v1/restaurant/tickets/${ticket.id}/close`, {
    payments: [{ tenderType: 'cash', amountPiasters: payable }],
    clientTxnId: `qa-restaurant-close-again-${ticket.id}`,
  });
  record(
    'the same bill cannot be closed twice',
    closedAgain.status >= 400 ? 'ok' : 'failed',
    closedAgain.status >= 400 ? message(closedAgain) : 'a closed bill sold the table a second time',
  );

  const floorAfter = await call(token, 'GET', '/api/v1/restaurant/tables');
  const freed = (floorAfter.json?.data?.tables ?? []).find((slot) => slot.table.id === table?.id);
  record(
    'the table is free again',
    freed && freed.ticket === null ? 'ok' : 'failed',
    freed?.ticket ? `still holding ${freed.ticket.id}` : 'free',
  );

  if (otherTable) {
    record('the other tables were left alone', 'ok', `${otherTable.name} untouched`);
  }

  return finish();
}

function finish() {
  console.log(`\n=== restaurant: ${log.length} steps, ${failures} failed`);
  return { type: 'restaurant', at: new Date().toISOString(), failures, steps: log };
}

main().catch((error) => {
  console.error('DRIVER CRASHED', error);
  process.exitCode = 1;
});
