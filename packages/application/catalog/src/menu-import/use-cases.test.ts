import { describe, expect, it } from 'vitest';
import { headerText, type MenuColumnSpec } from '@packages/domain-catalog';
import {
  CommitMenuImportUseCase,
  MenuImportError,
  PreviewMenuImportUseCase,
  buildChangeSet,
  GetMenuImportTemplateUseCase,
} from './use-cases';
import type {
  MenuImportCatalogReader,
  MenuImportChangeSet,
  MenuImportSheet,
  MenuImportSourceReader,
  MenuImportWriter,
  MenuTemplateWriter,
} from './ports';
import type { MenuImportCatalogSnapshot, SheetRows } from '@packages/domain-catalog';

const catalog: MenuImportCatalogSnapshot = {
  units: [{ id: 'u1', name: 'قطعة', abbreviation: 'PCS' }],
  categories: [{ id: 'c1', name: { ar: 'بقالة', en: 'Groceries' } }],
  taxCategories: [],
  products: [
    {
      id: 'p-tea',
      name: 'شاي',
      variantId: 'v-tea',
      sku: 'A000001',
      barcode: null,
      pricePiasters: 2500,
      costPiasters: 1850,
      unitId: 'u1',
      categoryId: 'c1',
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

/** A source reader that returns fixed rows and a hash of the bytes it was given. */
class FakeSource implements MenuImportSourceReader {
  public constructor(private readonly rows: SheetRows) {}

  public async read(bytes: Uint8Array, fileName: string): Promise<MenuImportSheet> {
    return {
      rows: this.rows,
      sheetHash: `hash-${bytes.length}`,
      fileName,
      singleSheet: false,
    };
  }
}

class StaticCatalog implements MenuImportCatalogReader {
  public constructor(private readonly snapshotValue: MenuImportCatalogSnapshot = catalog) {}
  public async snapshot(): Promise<MenuImportCatalogSnapshot> {
    return this.snapshotValue;
  }
}

/** A writer that keeps its data in memory and can be told to fail. */
class InMemoryWriter implements MenuImportWriter {
  public applied: MenuImportChangeSet[] = [];
  public constructor(private readonly failWith?: Error) {}

  public async apply(changeSet: MenuImportChangeSet): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.applied.push(changeSet);
  }
}

const rows = (...data: SheetRows): SheetRows => [header, ...data];

const preview = (source: MenuImportSourceReader) =>
  new PreviewMenuImportUseCase(source, new StaticCatalog());

const commit = (source: MenuImportSourceReader, writer: MenuImportWriter) =>
  new CommitMenuImportUseCase(source, new StaticCatalog(), writer, undefined, { generate: () => 'id-1' });

describe('preview', () => {
  it('writes nothing at all', async () => {
    const writer = new InMemoryWriter();
    const result = await preview(new FakeSource(rows(['صنف جديد', 'قطعة', 5, '20.00', '12.00', '60.00']))).execute({
      companyId: 'c1',
      bytes: new Uint8Array([1, 2, 3]),
      fileName: 'menu.xlsx',
      locale: 'ar',
      numbering: 'automatic',
      applyQuantityToStock: false,
    });

    expect(result.counts.create).toBe(1);
    expect(result.sheetHash).toBe('hash-3');
    expect(result.importable).toBe(true);
    expect(writer.applied).toHaveLength(0);
  });

  it('says a sheet is not importable when the header is missing', async () => {
    const result = await preview(new FakeSource([['a', 'b']])).execute({
      companyId: 'c1',
      bytes: new Uint8Array([1]),
      fileName: 'menu.xlsx',
      locale: 'ar',
      numbering: 'automatic',
      applyQuantityToStock: false,
    });

    expect(result.importable).toBe(false);
    expect(result.plan.issues[0].code).toBe('HEADER_NOT_FOUND');
  });
});

describe('commit', () => {
  const input = {
    companyId: 'c1',
    bytes: new Uint8Array([1, 2, 3]),
    fileName: 'menu.xlsx',
    locale: 'ar' as const,
    numbering: 'automatic' as const,
    applyQuantityToStock: false,
    confirmedSheetHash: 'hash-3',
    importedBy: 'user-1',
  };

  it('writes the confirmed sheet and reports what it did', async () => {
    const writer = new InMemoryWriter();
    const result = await commit(new FakeSource(rows(['صنف جديد', 'قطعة', 5, '20.00', '12.00', '60.00'])), writer).execute(input);

    expect(result).toMatchObject({ created: 1, updated: 0, skipped: 0, failed: 0 });
    expect(writer.applied[0].creates[0]).toMatchObject({
      name: 'صنف جديد',
      sku: 'A000002',
      pricePiasters: 2000,
      costPiasters: 1200,
    });
  });

  it('refuses a file that changed after the preview, and writes nothing', async () => {
    const writer = new InMemoryWriter();
    await expect(
      commit(new FakeSource(rows(['صنف جديد', 'قطعة', 5, '20.00', '12.00', '60.00'])), writer).execute({
        ...input,
        confirmedSheetHash: 'hash-of-another-file',
      }),
    ).rejects.toMatchObject({ code: 'MENU_IMPORT_SHEET_CHANGED' });

    expect(writer.applied).toHaveLength(0);
  });

  it('leaves no half menu behind when the write fails', async () => {
    const writer = new InMemoryWriter(new Error('database went away'));
    await expect(
      commit(new FakeSource(rows(['صنف جديد', 'قطعة', 5, '20.00', '12.00', '60.00'])), writer).execute(input),
    ).rejects.toThrow('database went away');

    // The writer never applied anything, and the caller got an error rather than
    // a report claiming a menu was imported.
    expect(writer.applied).toHaveLength(0);
  });

  it('imports the valid rows and reports the ones it could not', async () => {
    const writer = new InMemoryWriter();
    const result = await commit(
      new FakeSource(
        rows(
          ['صنف جديد', 'قطعة', 5, '20.00', '12.00', '60.00'],
          ['', 'قطعة', 2, '10.00', '5.00', '10.00'],
        ),
      ),
      writer,
    ).execute(input);

    expect(result).toMatchObject({ created: 1, failed: 1 });
    expect(result.rows[1].action).toBe('error');
  });

  it('does not clear a stored cost when the sheet leaves the price blank', async () => {
    const writer = new InMemoryWriter();
    await commit(new FakeSource(rows(['شاي', 'قطعة', 1, '27.00', '', ''])), writer).execute(input);

    const update = writer.applied[0].updates[0];
    expect(update.pricePiasters).toBe(2700);
    expect(update).not.toHaveProperty('costPiasters');
  });
});
