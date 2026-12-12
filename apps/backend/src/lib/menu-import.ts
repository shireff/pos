/**
 * The menu import's adapters (docs/Menu_Import.md).
 *
 * Four small pieces, each mapping one port onto something real:
 *
 * - the source reader turns an uploaded workbook or CSV into rows, and hashes the
 *   bytes so the commit can prove it is importing the file the shop confirmed;
 * - the catalog reader collects the units, categories, tax categories and products
 *   the planner matches against;
 * - the template writer turns the generated sheets into an xlsx download;
 * - the writer applies a change set inside one transaction.
 *
 * The transaction is not a nicety. A menu import that writes 120 of 140 products
 * and stops leaves the shop with a catalog that is half old and half new and no
 * record of where the seam is, so the writer refuses to run where it cannot be
 * atomic rather than doing a best effort.
 */
import { createHash } from 'node:crypto';
import { MongoServerError } from 'mongodb';
import {
  readCsv,
  readXlsx,
  SpreadsheetError,
  writeXlsx,
  blank,
  money,
  num,
  text,
  type SheetInput,
  type XlsxCell,
} from '@packages/infrastructure-spreadsheet';
import type {
  MenuImportCatalogSnapshot,
  MenuImportExistingProduct,
  MenuTemplateSheet,
  TemplateCell,
} from '@packages/domain-catalog';
import { MenuImportError } from '@packages/application-catalog';
import type {
  MenuImportCatalogReader,
  MenuImportChangeSet,
  MenuImportSheet,
  MenuImportSourceReader,
  MenuImportWriter,
  MenuTemplateFile,
  MenuTemplateWriter,
} from '@packages/application-catalog';
import { getMongoDb, initMongoConnection } from './cloud-db';

/** Reads an `.xlsx` upload, or a CSV for a shop that saved the sheet as text. */
export class WorkbookMenuImportSourceReader implements MenuImportSourceReader {
  public async read(bytes: Uint8Array, fileName: string): Promise<MenuImportSheet> {
    const sheetHash = createHash('sha256').update(Buffer.from(bytes)).digest('hex');
    const isCsv = /\.csv$/i.test(fileName);

    if (isCsv) {
      const rows = readCsv(Buffer.from(bytes).toString('utf8')).map((row) =>
        row.map((cell) => (cell === '' ? null : cell)),
      );
      return { rows, sheetHash, fileName, singleSheet: true };
    }

    try {
      const workbook = readXlsx(bytes);
      const first = workbook.sheets[0];
      if (!first) throw new MenuImportError('MENU_IMPORT_SHEET_UNREADABLE', 'The workbook has no sheets.');
      return {
        rows: first.rows.map((row) => row.map((cell) => cell.value)),
        sheetHash,
        fileName,
        singleSheet: workbook.sheets.length < 2,
      };
    } catch (error) {
      if (error instanceof SpreadsheetError) {
        throw new MenuImportError(
          'MENU_IMPORT_SHEET_UNREADABLE',
          `The file could not be read as a spreadsheet (${error.message}).`,
        );
      }
      throw error;
    }
  }
}

/** Turns the generated template sheets into an xlsx file. */
export class XlsxMenuTemplateWriter implements MenuTemplateWriter {
  public write(sheets: readonly MenuTemplateSheet[]): MenuTemplateFile {
    const convert = (cell: TemplateCell): XlsxCell => {
      switch (cell.kind) {
        case 'text':
          return text(cell.text);
        case 'number':
          return cell.money ? money(cell.value) : num(cell.value);
        case 'formula':
          return { kind: 'formula', formula: cell.formula, cached: cell.cached, money: true };
        default:
          return blank();
      }
    };

    const input: SheetInput[] = sheets.map((sheet) => ({
      name: sheet.name,
      headerRow: sheet.headerRow,
      rightToLeft: sheet.rightToLeft,
      columnWidths: sheet.widths,
      rows: sheet.rows.map((row) => row.map(convert)),
    }));

    return {
      bytes: writeXlsx(input),
      fileName: 'menu-import-template.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
}

/** Reads the shop's own catalog for matching and for the accepted values sheet. */
export class MongoMenuCatalogReader implements MenuImportCatalogReader {
  public async snapshot(companyId: string): Promise<MenuImportCatalogSnapshot> {
    const db = await getMongoDb();
    const [unitDocs, categoryDocs, taxDocs, productDocs] = await Promise.all([
      db.collection<any>('units').find({ company_id: companyId }).toArray(),
      db.collection<any>('categories').find({ company_id: companyId, is_deleted: { $ne: true } }).toArray(),
      db.collection<any>('tax_rules').find({ company_id: companyId }).toArray(),
      db.collection<any>('products').find({ company_id: companyId, is_deleted: { $ne: true } }).toArray(),
    ]);

    const variantDocs = await db
      .collection<any>('product_variants')
      .find({ product_id: { $in: productDocs.map((doc) => doc._id) }, is_deleted: { $ne: true } })
      .toArray();

    const variantsByProduct = new Map<string, any[]>();
    for (const variant of variantDocs) {
      const key = String(variant.product_id);
      variantsByProduct.set(key, [...(variantsByProduct.get(key) ?? []), variant]);
    }

    const products: MenuImportExistingProduct[] = [];
    for (const doc of productDocs) {
      const variants = variantsByProduct.get(String(doc._id)) ?? [null];
      for (const variant of variants) {
        products.push({
          id: String(doc._id),
          name: doc.name,
          variantId: variant ? String(variant._id) : null,
          sku: variant?.sku ?? null,
          barcode: variant?.barcode ?? null,
          pricePiasters: variant?.price_piasters ?? 0,
          costPiasters: variant?.cost_piasters ?? 0,
          unitId: doc.base_unit_id ? String(doc.base_unit_id) : null,
          categoryId: doc.category_id ? String(doc.category_id) : null,
          taxCategoryId: doc.tax_category_id ? String(doc.tax_category_id) : null,
        });
      }
    }

    return {
      units: unitDocs.map((doc) => ({
        id: String(doc._id),
        name: doc.unit_name ?? doc.name ?? '',
        abbreviation: doc.abbreviation ?? doc.unit_name ?? '',
      })),
      categories: categoryDocs.map((doc) => ({ id: String(doc._id), name: doc.name })),
      taxCategories: taxDocs.map((doc) => ({
        id: String(doc._id),
        name: doc.name ?? { ar: doc.name_ar ?? '', en: doc.name_en },
        ratePercent: doc.rate_percent ?? doc.rate ?? 0,
      })),
      products,
    };
  }
}

/**
 * Applies a menu change set inside one MongoDB transaction.
 *
 * When the deployment cannot run transactions (a standalone `mongod`, which is
 * what an embedded install gives you unless it is started as a single-node
 * replica set) the writer refuses with `MENU_IMPORT_ATOMICITY_UNAVAILABLE`
 * instead of falling back to individual writes. Importing half a menu quietly is
 * worse than saying the database is not configured for an atomic import.
 */
export class MongoMenuImportWriter implements MenuImportWriter {
  public async apply(changeSet: MenuImportChangeSet): Promise<void> {
    const connection = await initMongoConnection();
    const db = connection.db();
    const session = connection.getClient().startSession();
    const now = new Date();

    try {
      await session.withTransaction(async () => {
        for (const create of changeSet.creates) {
          await db.collection('products').insertOne(
            {
              _id: create.productId as never,
              company_id: changeSet.companyId,
              category_id: create.categoryId,
              name: create.name,
              description: create.description,
              base_unit_id: create.unitId,
              product_type: 'simple',
              is_bundle: false,
              is_serialized: false,
              requires_batch_tracking: false,
              is_deleted: false,
              created_at: now,
              updated_at: now,
            },
            { session },
          );
          await db.collection('product_variants').insertOne(
            {
              _id: create.variantId as never,
              product_id: create.productId,
              sku: create.sku,
              barcode: create.barcode,
              attributes_json: create.attributes,
              price_piasters: create.pricePiasters,
              cost_piasters: create.costPiasters,
              is_deleted: false,
              created_at: now,
              updated_at: now,
            },
            { session },
          );
        }

        for (const update of changeSet.updates) {
          const productFields: Record<string, unknown> = { updated_at: now };
          if (update.name !== undefined) productFields.name = update.name;
          if (update.categoryId !== undefined) productFields.category_id = update.categoryId;
          if (update.taxCategoryId !== undefined) productFields.tax_category_id = update.taxCategoryId;
          const unitId = (update as unknown as { unitId?: string }).unitId;
          if (unitId !== undefined) productFields.base_unit_id = unitId;
          await db
            .collection('products')
            .updateOne({ _id: update.productId as never, company_id: changeSet.companyId }, { $set: productFields }, { session });

          const variantFields: Record<string, unknown> = { updated_at: now };
          if (update.pricePiasters !== undefined) variantFields.price_piasters = update.pricePiasters;
          if (update.costPiasters !== undefined) variantFields.cost_piasters = update.costPiasters;
          if (update.sku !== undefined) variantFields.sku = update.sku;
          if (update.barcode !== undefined) variantFields.barcode = update.barcode;
          if (update.variantId) {
            await db
              .collection('product_variants')
              .updateOne({ _id: update.variantId as never }, { $set: variantFields }, { session });
          }
        }
      });
    } catch (error) {
      if (error instanceof MongoServerError && (error.code === 20 || error.code === 303)) {
        throw new MenuImportError(
          'MENU_IMPORT_ATOMICITY_UNAVAILABLE',
          'This database is not running as a replica set, so a menu import cannot be applied atomically. Start the database as a single-node replica set, then import again.',
          503,
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }
}
