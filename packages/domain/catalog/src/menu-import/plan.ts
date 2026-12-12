/**
 * Turns a menu sheet into a plan: what will happen to every row, before anything
 * is written.
 *
 * The plan is the whole point of the feature. A shop that uploads a sheet of two
 * hundred items is not going to read a report afterwards and find the four rows
 * that failed; it needs to see, per row, whether it will be created, updated or
 * skipped, and for the ones that cannot be imported, which column and why, in the
 * language it reads. Nothing in this module writes: it is pure, so the preview and
 * the commit are the same computation over the same bytes.
 *
 * Two decisions worth naming:
 *
 * - A purchase price of zero is accepted and means the cost is unknown (see
 *   pricing/cost.ts). It is not a validation error, because the normal case is an
 *   item the shop already stocks.
 * - The line total is computed here and compared with the number the sheet shows.
 *   A sheet whose arithmetic disagrees with its own numbers is reported per row,
 *   and the computed value is the one that is used, because it is the one the
 *   importer can defend.
 */
import { matchColumnHeader, MENU_COLUMNS, type MenuColumnKey } from './columns';
import { menuIssue, type MenuImportIssue, type MenuImportIssueCode } from './issues';
import { formatPiasters, parseMoneyToPiasters, parseQuantity, type NumberProblem } from './numbers';

/** A cell as the sheet holds it. */
export type SheetCellValue = string | number | boolean | null;

/** Rows of a sheet, header included. */
export type SheetRows = readonly (readonly SheetCellValue[])[];

export interface MenuImportUnit {
  readonly id: string;
  readonly name: string;
  readonly abbreviation: string;
}

export interface MenuImportCategory {
  readonly id: string;
  readonly name: { readonly ar: string; readonly en?: string };
}

export interface MenuImportTaxCategory {
  readonly id: string;
  readonly name: { readonly ar: string; readonly en?: string };
  readonly ratePercent: number;
}

export interface MenuImportExistingProduct {
  readonly id: string;
  readonly name: string;
  readonly variantId: string | null;
  readonly sku: string | null;
  readonly barcode: string | null;
  readonly pricePiasters: number;
  readonly costPiasters: number;
  readonly unitId: string | null;
  readonly categoryId: string | null;
  readonly taxCategoryId: string | null;
}

/** Everything the planner needs to know about the shop. */
export interface MenuImportCatalogSnapshot {
  readonly units: readonly MenuImportUnit[];
  readonly categories: readonly MenuImportCategory[];
  readonly taxCategories: readonly MenuImportTaxCategory[];
  readonly products: readonly MenuImportExistingProduct[];
}

/** Automatic numbering allocates the next code; manual numbering requires one. */
export type NumberingMode = 'automatic' | 'manual';

export interface MenuImportPlanInput {
  readonly rows: SheetRows;
  readonly catalog: MenuImportCatalogSnapshot;
  readonly locale: 'ar' | 'en';
  readonly numbering: NumberingMode;
  /**
   * Whether the caller will apply the sheet's quantity to stock. When false the
   * preview says so on every row, rather than leaving the shop to discover later
   * that the quantity went nowhere.
   */
  readonly applyQuantityToStock: boolean;
}

/** One field that will change on an existing product. */
export interface MenuImportChange {
  readonly field: 'name' | 'salePrice' | 'purchasePrice' | 'unit' | 'category' | 'taxCategory' | 'barcode' | 'itemCode';
  readonly from: string;
  readonly to: string;
}

export type MenuImportRowAction = 'create' | 'update' | 'skip' | 'error';

/** A row, fully resolved, ready to be written. */
export interface MenuImportResolvedRow {
  readonly productName: string;
  readonly variantName: string | null;
  readonly sku: string;
  readonly barcode: string | null;
  readonly unitId: string;
  readonly categoryId: string | null;
  readonly taxCategoryId: string | null;
  readonly quantity: number;
  readonly salePricePiasters: number;
  readonly purchasePricePiasters: number;
  readonly lineTotalPiasters: number;
  readonly attributes: Readonly<Record<string, string>>;
}

/** One row of the plan. */
export interface MenuImportRowPlan {
  /** The row number as Excel shows it, so the shop can find it. */
  readonly rowNumber: number;
  readonly action: MenuImportRowAction;
  readonly productName: string | null;
  readonly matchedProductId?: string;
  readonly matchedVariantId?: string | null;
  readonly matchedBy?: 'barcode' | 'itemCode' | 'name';
  readonly issues: readonly MenuImportIssue[];
  readonly changes: readonly MenuImportChange[];
  readonly resolved?: MenuImportResolvedRow;
}

export interface MenuImportCounts {
  readonly total: number;
  readonly create: number;
  readonly update: number;
  readonly skip: number;
  readonly error: number;
  /** Rows that carried no data at all; they are counted, not listed. */
  readonly empty: number;
}

export interface MenuImportPlan {
  readonly locale: 'ar' | 'en';
  readonly headerRowNumber: number | null;
  readonly rows: readonly MenuImportRowPlan[];
  readonly counts: MenuImportCounts;
  /** Problems with the sheet itself rather than a row. Non-empty means nothing imports. */
  readonly issues: readonly MenuImportIssue[];
}

/** The prefixes that mark the template's example row. */
export const EXAMPLE_ROW_PREFIXES = ['مثال:', 'Example:', 'مثال :', 'Example :'] as const;

/** Issues that are reported but do not stop a row from importing. */
const WARNING_CODES = new Set<MenuImportIssueCode>(['LINE_TOTAL_MISMATCH', 'LINE_TOTAL_NOT_A_NUMBER', 'QUANTITY_NOT_APPLIED']);

/** Normalises a name for comparison: Arabic letter variants, tatweel, case, spacing. */
export function normalizeName(value: string): string {
  return value
    .replace(/\u0640/g, '')
    .replace(/[\u0623\u0625\u0622]/g, '\u0627')
    .replace(/\u0649/g, '\u064a')
    .replace(/\u0629/g, '\u0647')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** A cell as text, for matching and for the error message. */
function cellText(value: SheetCellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return value.trim();
}

/** Whether a row holds nothing at all. */
function isBlankRow(row: readonly SheetCellValue[]): boolean {
  return row.every((cell) => cellText(cell) === '');
}

/** Whether a product name is the template's example rather than the shop's own. */
export function isExampleRow(name: string): boolean {
  const trimmed = name.trim();
  return EXAMPLE_ROW_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/** The problem a failed number parse becomes, in the row's language. */
function numberIssue(
  column: MenuColumnKey,
  columnLabel: string,
  problem: NumberProblem,
  raw: string,
): MenuImportIssue {
  switch (problem) {
    case 'empty':
      return menuIssue('MISSING_REQUIRED', column, { column: columnLabel });
    case 'negative':
      return menuIssue('NEGATIVE_NOT_ALLOWED', column, { column: columnLabel, value: raw });
    case 'too-many-decimals':
      return menuIssue('TOO_MANY_DECIMALS', column, { column: columnLabel, value: raw });
    case 'not-a-number':
    default:
      return menuIssue('NOT_A_NUMBER', column, { column: columnLabel, value: raw });
  }
}

/**
 * Allocates the next automatic item codes.
 *
 * The codes are a prefix and a fixed-width number, so they sort, they read the
 * same on a label and on a shelf, and the next one is the highest existing plus
 * one rather than a count: deleting an item must not hand its code to a new one.
 */
export function allocateItemCodes(existingCodes: readonly string[], count: number, prefix = 'A'): string[] {
  const pattern = new RegExp(`^${prefix}(\\d{6})$`);
  let highest = 0;
  for (const code of existingCodes) {
    const match = pattern.exec(code.trim());
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  const codes: string[] = [];
  for (let index = 1; index <= count; index++) {
    codes.push(`${prefix}${String(highest + index).padStart(6, '0')}`);
  }
  return codes;
}

interface ResolvedLookup {
  readonly units: Map<string, MenuImportUnit>;
  readonly categories: Map<string, MenuImportCategory>;
  readonly taxCategories: Map<string, MenuImportTaxCategory>;
  readonly byBarcode: Map<string, MenuImportExistingProduct>;
  readonly bySku: Map<string, MenuImportExistingProduct>;
  readonly byName: Map<string, MenuImportExistingProduct>;
}

/** Indexes the shop's catalog the way the sheet is matched against it. */
function buildLookup(catalog: MenuImportCatalogSnapshot): ResolvedLookup {
  const units = new Map<string, MenuImportUnit>();
  for (const unit of catalog.units) {
    for (const key of [unit.name, unit.abbreviation]) {
      const normalized = normalizeName(key);
      if (normalized !== '' && !units.has(normalized)) units.set(normalized, unit);
    }
  }

  const categories = new Map<string, MenuImportCategory>();
  for (const category of catalog.categories) {
    for (const key of [category.name.ar, category.name.en ?? '']) {
      const normalized = normalizeName(key);
      if (normalized !== '' && !categories.has(normalized)) categories.set(normalized, category);
    }
  }

  const taxCategories = new Map<string, MenuImportTaxCategory>();
  for (const tax of catalog.taxCategories) {
    for (const key of [tax.name.ar, tax.name.en ?? '']) {
      const normalized = normalizeName(key);
      if (normalized !== '' && !taxCategories.has(normalized)) taxCategories.set(normalized, tax);
    }
  }

  const byBarcode = new Map<string, MenuImportExistingProduct>();
  const bySku = new Map<string, MenuImportExistingProduct>();
  const byName = new Map<string, MenuImportExistingProduct>();
  for (const product of catalog.products) {
    if (product.barcode) byBarcode.set(product.barcode.trim(), product);
    if (product.sku) bySku.set(product.sku.trim().toLowerCase(), product);
    const normalized = normalizeName(product.name);
    if (!byName.has(normalized)) byName.set(normalized, product);
  }

  return { units, categories, taxCategories, byBarcode, bySku, byName };
}

/** Names of the accepted values, for the message that says what was allowed. */
function acceptedNames(values: readonly string[], limit = 8): string {
  if (values.length === 0) return '-';
  const shown = values.slice(0, limit).join(', ');
  return values.length > limit ? `${shown}, …` : shown;
}

/** Finds the header row: the first row that names at least a product and a quantity. */
function findHeaderRow(rows: SheetRows): { rowNumber: number; mapping: Map<MenuColumnKey, number> } | null {
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index] ?? [];
    const mapping = new Map<MenuColumnKey, number>();
    row.forEach((cell, column) => {
      const spec = matchColumnHeader(cell);
      if (spec && !mapping.has(spec.key)) mapping.set(spec.key, column);
    });
    // Two required columns are enough to tell a header from a row of data that
    // happens to contain a word the importer recognises.
    if (mapping.has('productName') && (mapping.has('quantity') || mapping.has('salePrice'))) {
      return { rowNumber: index + 1, mapping };
    }
  }
  return null;
}

/** Reads a cell by column key. */
function cellAt(
  row: readonly SheetCellValue[],
  mapping: Map<MenuColumnKey, number>,
  key: MenuColumnKey,
): SheetCellValue {
  const index = mapping.get(key);
  return index === undefined ? null : (row[index] ?? null);
}

/**
 * Plans the import.
 *
 * Pure: the same rows and the same catalog always produce the same plan, which is
 * what lets the commit re-run the preview on the bytes it was given instead of
 * trusting a plan the client sent back.
 */
export function planMenuImport(input: MenuImportPlanInput): MenuImportPlan {
  const header = findHeaderRow(input.rows);
  if (!header) {
    return {
      locale: input.locale,
      headerRowNumber: null,
      rows: [],
      counts: { total: 0, create: 0, update: 0, skip: 0, error: 0, empty: 0 },
      issues: [menuIssue('HEADER_NOT_FOUND', null)],
    };
  }

  const lookup = buildLookup(input.catalog);
  const { mapping } = header;
  const labelOf = (key: MenuColumnKey): string => {
    const spec = MENU_COLUMNS.find((column) => column.key === key);
    return spec ? spec.header[input.locale] : key;
  };

  const planned: MenuImportRowPlan[] = [];
  let emptyCount = 0;
  /** Product names and barcodes already claimed by an earlier row in this sheet. */
  const claimedNames = new Map<string, number>();
  const claimedBarcodes = new Map<string, number>();
  const existingCodes = input.catalog.products.map((product) => product.sku ?? '');
  const pendingCreates: Array<{ index: number; row: MenuImportRowPlan }> = [];

  for (let index = header.rowNumber; index < input.rows.length; index++) {
    const row = input.rows[index] ?? [];
    if (isBlankRow(row)) {
      emptyCount += 1;
      continue;
    }

    const rowNumber = index + 1;
    const issues: MenuImportIssue[] = [];
    const productName = cellText(cellAt(row, mapping, 'productName'));
    const variantName = cellText(cellAt(row, mapping, 'variant'));
    const itemCode = cellText(cellAt(row, mapping, 'itemCode'));
    const barcode = cellText(cellAt(row, mapping, 'barcode'));
    const unitText = cellText(cellAt(row, mapping, 'unit'));
    const categoryText = cellText(cellAt(row, mapping, 'category'));
    const taxText = cellText(cellAt(row, mapping, 'taxCategory'));
    const quantityRaw = cellAt(row, mapping, 'quantity');
    const saleRaw = cellAt(row, mapping, 'salePrice');
    const purchaseRaw = cellAt(row, mapping, 'purchasePrice');
    const lineTotalRaw = cellAt(row, mapping, 'lineTotal');

    // The template ships with one filled example row. Importing it would create a
    // product nobody asked for, so it is recognised and skipped, visibly.
    if (productName !== '' && isExampleRow(productName)) {
      planned.push({
        rowNumber,
        action: 'skip',
        productName,
        issues: [menuIssue('EXAMPLE_ROW', null)],
        changes: [],
      });
      continue;
    }

    if (productName === '') {
      issues.push(menuIssue('MISSING_REQUIRED', 'productName', { column: labelOf('productName') }));
    }

    // ── numbers ───────────────────────────────────────────────────────────────
    const quantity = parseQuantity(quantityRaw);
    if (!quantity.ok) {
      issues.push(numberIssue('quantity', labelOf('quantity'), quantity.problem, cellText(quantityRaw)));
    } else if (quantity.value <= 0) {
      issues.push(menuIssue('QUANTITY_NOT_POSITIVE', 'quantity', { value: cellText(quantityRaw) }));
    }

    const salePrice = parseMoneyToPiasters(saleRaw);
    if (!salePrice.ok) {
      issues.push(numberIssue('salePrice', labelOf('salePrice'), salePrice.problem, cellText(saleRaw)));
    }

    // A blank purchase price is not an error: it means the cost is not known.
    // Zero is accepted for the same reason (see pricing/cost.ts).
    let purchasePricePiasters = 0;
    if (cellText(purchaseRaw) !== '') {
      const purchasePrice = parseMoneyToPiasters(purchaseRaw);
      if (!purchasePrice.ok) {
        issues.push(numberIssue('purchasePrice', labelOf('purchasePrice'), purchasePrice.problem, cellText(purchaseRaw)));
      } else {
        purchasePricePiasters = purchasePrice.value;
      }
    }

    // ── unit, category, tax ───────────────────────────────────────────────────
    const unit = lookup.units.get(normalizeName(unitText));
    if (unitText === '') {
      issues.push(menuIssue('MISSING_REQUIRED', 'unit', { column: labelOf('unit') }));
    } else if (!unit) {
      issues.push(
        menuIssue('UNKNOWN_UNIT', 'unit', {
          value: unitText,
          accepted: acceptedNames(input.catalog.units.map((candidate) => candidate.name)),
        }),
      );
    }

    let categoryId: string | null = null;
    if (categoryText !== '') {
      const category = lookup.categories.get(normalizeName(categoryText));
      if (!category) {
        issues.push(
          menuIssue('UNKNOWN_CATEGORY', 'category', {
            value: categoryText,
            accepted: acceptedNames(input.catalog.categories.map((candidate) => candidate.name[input.locale] ?? candidate.name.ar)),
          }),
        );
      } else {
        categoryId = category.id;
      }
    }

    let taxCategoryId: string | null = null;
    if (taxText !== '') {
      const tax = lookup.taxCategories.get(normalizeName(taxText));
      if (!tax) {
        issues.push(
          menuIssue('UNKNOWN_TAX_CATEGORY', 'taxCategory', {
            value: taxText,
            accepted: acceptedNames(input.catalog.taxCategories.map((candidate) => candidate.name[input.locale] ?? candidate.name.ar)),
          }),
        );
      } else {
        taxCategoryId = tax.id;
      }
    }

    // ── matching an existing product ──────────────────────────────────────────
    const matchedByBarcode = barcode !== '' ? lookup.byBarcode.get(barcode) : undefined;
    const matchedBySku = itemCode !== '' ? lookup.bySku.get(itemCode.toLowerCase()) : undefined;
    const matchedByName = productName !== '' ? lookup.byName.get(normalizeName(productName)) : undefined;
    const matched = matchedByBarcode ?? matchedBySku ?? matchedByName;
    const matchedBy: 'barcode' | 'itemCode' | 'name' | undefined = matchedByBarcode
      ? 'barcode'
      : matchedBySku
        ? 'itemCode'
        : matchedByName
          ? 'name'
          : undefined;

    // A code or barcode decides identity, so a row whose name differs from the
    // product that owns it is a collision, not a rename: the shop believes it is
    // adding an item and would otherwise silently change an existing one.
    if (matched && matchedBy !== 'name' && productName !== '' && normalizeName(matched.name) !== normalizeName(productName)) {
      issues.push(
        matchedBy === 'barcode'
          ? menuIssue('BARCODE_TAKEN', 'barcode', { value: barcode, name: matched.name })
          : menuIssue('CODE_TAKEN', 'itemCode', { value: itemCode, name: matched.name }),
      );
    }
    // Matched by name, but the typed code belongs to something else.
    if (matched && matchedBy === 'name' && itemCode !== '') {
      const owner = lookup.bySku.get(itemCode.toLowerCase());
      if (owner && owner.id !== matched.id) {
        issues.push(menuIssue('CODE_TAKEN', 'itemCode', { value: itemCode, name: owner.name }));
      }
    }
    if (matched && barcode !== '' && matched.barcode && matched.barcode !== barcode) {
      issues.push(menuIssue('BARCODE_CONFLICT', 'barcode', { value: barcode, name: matched.name, found: matched.barcode }));
    }
    if (input.numbering === 'manual' && itemCode === '') {
      issues.push(menuIssue('CODE_REQUIRED', 'itemCode'));
    }

    // ── duplicates inside the sheet ───────────────────────────────────────────
    if (!matched && productName !== '') {
      const key = normalizeName(productName);
      const firstRow = claimedNames.get(key);
      if (firstRow !== undefined) {
        issues.push(menuIssue('DUPLICATE_IN_SHEET', 'productName', { name: productName, row: firstRow }));
      } else {
        claimedNames.set(key, rowNumber);
      }
    }
    if (!matched && barcode !== '') {
      const firstRow = claimedBarcodes.get(barcode);
      if (firstRow !== undefined) {
        issues.push(menuIssue('BARCODE_TAKEN', 'barcode', { value: barcode, name: productName, row: firstRow }));
      } else {
        claimedBarcodes.set(barcode, rowNumber);
      }
    }

    // ── the sheet's own arithmetic ────────────────────────────────────────────
    const computedLineTotal = Math.round((quantity.ok ? quantity.value : 0) * purchasePricePiasters);
    if (cellText(lineTotalRaw) !== '') {
      const sheetTotal = parseMoneyToPiasters(lineTotalRaw);
      if (!sheetTotal.ok) {
        issues.push(menuIssue('LINE_TOTAL_NOT_A_NUMBER', 'lineTotal', { value: cellText(lineTotalRaw) }));
      } else if (sheetTotal.value !== computedLineTotal) {
        issues.push(
          menuIssue('LINE_TOTAL_MISMATCH', 'lineTotal', {
            found: formatPiasters(sheetTotal.value),
            expected: formatPiasters(computedLineTotal),
          }),
        );
      }
    }

    const resolved: MenuImportResolvedRow | undefined =
      quantity.ok && salePrice.ok && unit
        ? {
            productName,
            variantName: variantName === '' ? null : variantName,
            sku: itemCode,
            barcode: barcode === '' ? null : barcode,
            unitId: unit.id,
            categoryId,
            taxCategoryId,
            quantity: quantity.value,
            salePricePiasters: salePrice.value,
            purchasePricePiasters,
            lineTotalPiasters: computedLineTotal,
            attributes: variantName === '' ? {} : { variant: variantName },
          }
        : undefined;

    const blocking = issues.filter((issue) => !WARNING_CODES.has(issue.code));

    if (blocking.length > 0) {
      planned.push({ rowNumber, action: 'error', productName: productName === '' ? null : productName, issues, changes: [] });
      continue;
    }

    if (!input.applyQuantityToStock) {
      issues.push(menuIssue('QUANTITY_NOT_APPLIED', 'quantity'));
    }

    if (!matched) {
      const rowPlan: MenuImportRowPlan = {
        rowNumber,
        action: 'create',
        productName,
        issues,
        changes: [],
        resolved,
      };
      pendingCreates.push({ index: planned.length, row: rowPlan });
      planned.push(rowPlan);
      continue;
    }

    // ── an existing product: what actually changes ────────────────────────────
    const changes: MenuImportChange[] = [];
    if (resolved) {
      if (matched.pricePiasters !== resolved.salePricePiasters) {
        changes.push({
          field: 'salePrice',
          from: formatPiasters(matched.pricePiasters),
          to: formatPiasters(resolved.salePricePiasters),
        });
      }
      // A blank purchase price leaves the stored cost alone: the item already
      // exists, which is exactly the case the sheet is allowed to leave empty.
      if (cellText(purchaseRaw) !== '' && matched.costPiasters !== resolved.purchasePricePiasters) {
        changes.push({
          field: 'purchasePrice',
          from: formatPiasters(matched.costPiasters),
          to: formatPiasters(resolved.purchasePricePiasters),
        });
      }
      if (matched.unitId !== null && matched.unitId !== resolved.unitId) {
        changes.push({ field: 'unit', from: matched.unitId, to: resolved.unitId });
      }
      if (categoryId !== null && matched.categoryId !== categoryId) {
        changes.push({ field: 'category', from: matched.categoryId ?? '', to: categoryId });
      }
      if (taxCategoryId !== null && matched.taxCategoryId !== taxCategoryId) {
        changes.push({ field: 'taxCategory', from: matched.taxCategoryId ?? '', to: taxCategoryId });
      }
      if (barcode !== '' && matched.barcode === null) {
        changes.push({ field: 'barcode', from: '', to: barcode });
      }
      if (itemCode !== '' && matched.sku === null) {
        changes.push({ field: 'itemCode', from: '', to: itemCode });
      }
    }

    planned.push({
      rowNumber,
      action: changes.length === 0 ? 'skip' : 'update',
      productName,
      matchedProductId: matched.id,
      matchedVariantId: matched.variantId,
      matchedBy,
      issues: changes.length === 0 ? [...issues, menuIssue('NO_CHANGES', null)] : issues,
      changes,
      resolved,
    });
  }

  // Automatic numbering is allocated after the whole sheet is read, so the codes
  // follow the file's order and never collide with a code the sheet brought.
  if (input.numbering === 'automatic' && pendingCreates.length > 0) {
    const sheetCodes = planned
      .map((row) => row.resolved?.sku ?? '')
      .filter((code) => code !== '');
    // The codes as they are written decide the next number; the lowercase set is
    // only for collision checks, because a000001 and A000001 are one code.
    const originalCodes = [...existingCodes, ...sheetCodes].filter((code) => code !== '');
    const taken = new Set(originalCodes.map((code) => code.toLowerCase()));
    const wanted = pendingCreates.filter((pending) => pending.row.resolved && pending.row.resolved.sku === '').length;
    // Allocate a few more than needed so a code the sheet already used is skipped
    // rather than handed out twice.
    const candidates = allocateItemCodes(originalCodes, wanted + sheetCodes.length + 1);
    let cursor = 0;
    for (const pending of pendingCreates) {
      if (!pending.row.resolved || pending.row.resolved.sku !== '') continue;
      let code = candidates[cursor++];
      while (taken.has(code.toLowerCase()) && cursor < candidates.length) code = candidates[cursor++];
      taken.add(code.toLowerCase());
      planned[pending.index] = { ...pending.row, resolved: { ...pending.row.resolved, sku: code } };
    }
  }

  const counts = {
    total: planned.length,
    create: planned.filter((row) => row.action === 'create').length,
    update: planned.filter((row) => row.action === 'update').length,
    skip: planned.filter((row) => row.action === 'skip').length,
    error: planned.filter((row) => row.action === 'error').length,
    empty: emptyCount,
  };

  return {
    locale: input.locale,
    headerRowNumber: header.rowNumber,
    rows: planned,
    counts,
    issues: [],
  };
}
