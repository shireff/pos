import { describe, expect, it } from 'vitest';
import { headerText, type MenuColumnSpec } from './columns';
import {
  allocateItemCodes,
  planMenuImport,
  type MenuImportCatalogSnapshot,
  type MenuImportPlanInput,
  type SheetRows,
} from './plan';

/** A catalog with one unit, one category, one tax category and two existing items. */
const catalog: MenuImportCatalogSnapshot = {
  units: [{ id: 'u1', name: 'قطعة', abbreviation: 'PCS' }],
  categories: [{ id: 'c1', name: { ar: 'بقالة', en: 'Groceries' } }],
  taxCategories: [{ id: 't1', name: { ar: 'ضريبة القيمة المضافة ١٤٪', en: 'VAT 14%' }, ratePercent: 14 }],
  products: [
    {
      id: 'p-tea',
      name: 'شاي العروسة ٢٥٠ جم',
      variantId: 'v-tea',
      sku: 'A000001',
      barcode: '6221031001234',
      pricePiasters: 2500,
      costPiasters: 1850,
      unitId: 'u1',
      categoryId: 'c1',
      taxCategoryId: 't1',
    },
    {
      id: 'p-sugar',
      name: 'سكر ناعم',
      variantId: 'v-sugar',
      sku: 'A000002',
      barcode: null,
      pricePiasters: 1000,
      costPiasters: 0,
      unitId: 'u1',
      categoryId: null,
      taxCategoryId: null,
    },
  ],
};

const spec = (key: MenuColumnSpec['key'], ar: string, en: string, required: boolean): MenuColumnSpec => ({
  key,
  header: { ar, en },
  kind: 'text',
  required,
  width: 10,
  example: null,
});

const header = [
  headerText(spec('productName', 'اسم الصنف', 'Product name', true)),
  headerText(spec('unit', 'الوحدة', 'Unit', true)),
  headerText(spec('quantity', 'الكمية', 'Quantity', true)),
  headerText(spec('salePrice', 'سعر البيع', 'Sale price', true)),
  headerText(spec('purchasePrice', 'سعر الشراء للوحدة', 'Purchase price per unit', false)),
  headerText(spec('lineTotal', 'إجمالي السطر', 'Line total', false)),
];

const plan = (rows: SheetRows, overrides: Partial<MenuImportPlanInput> = {}) =>
  planMenuImport({
    rows: [header, ...rows],
    catalog,
    locale: 'ar',
    numbering: 'automatic',
    applyQuantityToStock: false,
    ...overrides,
  });

describe('reading the sheet', () => {
  it('finds the header row even when the shop put a title above it', () => {
    const result = planMenuImport({
      rows: [['قائمة الأصناف'], header, [], ['شاي جديد', 'قطعة', 5, '20.00', '12.00', '60.00']],
      catalog,
      locale: 'ar',
      numbering: 'automatic',
      applyQuantityToStock: false,
    });

    expect(result.headerRowNumber).toBe(2);
    expect(result.rows[0].rowNumber).toBe(4);
    // The blank row under the header is counted, not listed.
    expect(result.counts.empty).toBe(1);
  });

  it('says the sheet has no header instead of importing nonsense', () => {
    const result = planMenuImport({
      rows: [['a', 'b'], ['c', 'd']],
      catalog,
      locale: 'ar',
      numbering: 'automatic',
      applyQuantityToStock: false,
    });

    expect(result.issues[0].code).toBe('HEADER_NOT_FOUND');
    expect(result.rows).toHaveLength(0);
  });

  it('skips the template example row instead of creating a product from it', () => {
    const result = plan([['مثال: شاي العروسة ٢٥٠ جم', 'قطعة', 12, '25.00', '18.50', '222.00']]);

    expect(result.rows[0].action).toBe('skip');
    expect(result.rows[0].issues[0].code).toBe('EXAMPLE_ROW');
    expect(result.counts.create).toBe(0);
  });
});

describe('a purchase price of zero', () => {
  it('imports as an unknown cost, not as an error and not as free', () => {
    const result = plan([['سكر ناعم ١ كجم', 'قطعة', 6, '15.00', '0', '0.00']]);

    expect(result.rows[0].action).toBe('create');
    expect(result.rows[0].resolved?.purchasePricePiasters).toBe(0);
    expect(result.rows[0].issues.map((issue) => issue.code)).not.toContain('NOT_A_NUMBER');
  });

  it('leaves the stored cost alone when the cell is blank on an existing item', () => {
    // The tea exists with a known cost; the sheet only wants its price changed.
    const result = plan([['شاي العروسة ٢٥٠ جم', 'قطعة', 1, '27.00', '', '']]);

    expect(result.rows[0].action).toBe('update');
    expect(result.rows[0].changes.map((change) => change.field)).toEqual(['salePrice']);
  });
});

describe('the line total the sheet carries', () => {
  it('flags a total that disagrees with its own numbers and uses the computed one', () => {
    // 5 x 12.00 is 60.00, not 55.00.
    const result = plan([['صنف جديد', 'قطعة', 5, '20.00', '12.00', '55.00']]);

    const row = result.rows[0];
    expect(row.issues.map((issue) => issue.code)).toContain('LINE_TOTAL_MISMATCH');
    expect(row.issues.find((issue) => issue.code === 'LINE_TOTAL_MISMATCH')?.column).toBe('lineTotal');
    expect(row.issues.find((issue) => issue.code === 'LINE_TOTAL_MISMATCH')?.message.ar).toContain('60.00');
    // The row still imports: the disagreement is reported, not fatal.
    expect(row.action).toBe('create');
    expect(row.resolved?.lineTotalPiasters).toBe(6000);
  });

  it('accepts a total the sheet computed itself', () => {
    const result = plan([['صنف جديد', 'قطعة', 5, '20.00', '12.00', '60.00']]);
    expect(result.rows[0].issues.map((issue) => issue.code)).not.toContain('LINE_TOTAL_MISMATCH');
  });
});

describe('rows that cannot be imported', () => {
  it('names the column and the reason in the shop language', () => {
    const result = plan([['', 'قطعة', 5, '20.00', '12.00', '60.00']]);

    const row = result.rows[0];
    expect(row.action).toBe('error');
    expect(row.issues[0].column).toBe('productName');
    expect(row.issues[0].message.ar).toContain('مطلوبة');
    expect(row.issues[0].message.en).toContain('required');
  });

  it('lists the accepted units when the unit does not exist', () => {
    const result = plan([['صنف جديد', 'كرتونة', 5, '20.00', '12.00', '60.00']]);

    const issue = result.rows[0].issues.find((candidate) => candidate.code === 'UNKNOWN_UNIT');
    expect(issue?.column).toBe('unit');
    expect(issue?.message.ar).toContain('قطعة');
    expect(result.rows[0].action).toBe('error');
  });

  it('reports a product listed twice in the same sheet', () => {
    const result = plan([
      ['صنف جديد', 'قطعة', 5, '20.00', '12.00', '60.00'],
      ['صنف جديد', 'قطعة', 3, '20.00', '12.00', '36.00'],
    ]);

    expect(result.rows[0].action).toBe('create');
    expect(result.rows[1].action).toBe('error');
    const issue = result.rows[1].issues.find((candidate) => candidate.code === 'DUPLICATE_IN_SHEET');
    expect(issue?.message.ar).toContain('السطر 2');
  });
});

describe('numbering', () => {
  it('allocates the next automatic code, past the codes already in use', () => {
    const result = plan([
      ['صنف أول', 'قطعة', 1, '10.00', '5.00', '5.00'],
      ['صنف ثان', 'قطعة', 1, '10.00', '5.00', '5.00'],
    ]);

    expect(result.rows[0].resolved?.sku).toBe('A000003');
    expect(result.rows[1].resolved?.sku).toBe('A000004');
  });

  it('requires a code when manual numbering is selected', () => {
    const result = plan([['صنف جديد', 'قطعة', 1, '10.00', '5.00', '5.00']], { numbering: 'manual' });

    expect(result.rows[0].action).toBe('error');
    expect(result.rows[0].issues.map((issue) => issue.code)).toContain('CODE_REQUIRED');
  });

  it('says which product already holds a manually typed code', () => {
    const withCode = [
      header[0],
      headerText(spec('itemCode', 'كود الصنف', 'Item code', false)),
      ...header.slice(1),
    ];
    const result = planMenuImport({
      rows: [withCode, ['صنف جديد', 'A000001', 'قطعة', 1, '10.00', '5.00', '5.00']],
      catalog,
      locale: 'ar',
      numbering: 'manual',
      applyQuantityToStock: false,
    });

    const issue = result.rows[0].issues.find((candidate) => candidate.code === 'CODE_TAKEN');
    expect(issue?.column).toBe('itemCode');
    expect(issue?.message.ar).toContain('شاي العروسة ٢٥٠ جم');
    expect(result.rows[0].action).toBe('error');
  });

  it('numbers in file order and never reuses a code', () => {
    expect(allocateItemCodes(['A000009'], 2)).toEqual(['A000010', 'A000011']);
    expect(allocateItemCodes([], 1)).toEqual(['A000001']);
  });
});

describe('existing products', () => {
  it('skips a row whose values already match', () => {
    const result = plan([['شاي العروسة ٢٥٠ جم', 'قطعة', 1, '25.00', '18.50', '18.50']]);

    expect(result.rows[0].action).toBe('skip');
    expect(result.rows[0].issues.map((issue) => issue.code)).toContain('NO_CHANGES');
  });

  it('reports the price change it will make', () => {
    const result = plan([['شاي العروسة ٢٥٠ جم', 'قطعة', 1, '27.00', '18.50', '18.50']]);

    expect(result.rows[0].action).toBe('update');
    expect(result.rows[0].matchedProductId).toBe('p-tea');
    expect(result.rows[0].changes).toEqual([{ field: 'salePrice', from: '25.00', to: '27.00' }]);
  });

  it('counts what the preview shows', () => {
    const result = plan([
      ['صنف جديد', 'قطعة', 5, '20.00', '12.00', '60.00'],
      ['شاي العروسة ٢٥٠ جم', 'قطعة', 1, '27.00', '18.50', '18.50'],
      ['شاي العروسة ٢٥٠ جم', 'قطعة', 1, '25.00', '18.50', '18.50'],
      ['', 'قطعة', 1, '10.00', '5.00', '5.00'],
    ]);

    expect(result.counts).toMatchObject({ total: 4, create: 1, update: 1, skip: 1, error: 1 });
  });

  it('says the quantity does not change stock when this lane does not write stock', () => {
    const result = plan([['صنف جديد', 'قطعة', 5, '20.00', '12.00', '60.00']], { applyQuantityToStock: false });

    expect(result.rows[0].issues.map((issue) => issue.code)).toContain('QUANTITY_NOT_APPLIED');
    expect(result.rows[0].action).toBe('create');
  });
});
