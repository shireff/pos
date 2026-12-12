/**
 * Preview and commit for a menu import.
 *
 * Both use cases run the same domain planner over the same bytes. The commit does
 * not accept a plan from the client: it re-reads the file and re-plans it, then
 * checks the hash against the one the preview returned. That is what makes
 * "nothing is written until he confirms" true rather than a promise the UI keeps
 * on the server's behalf: what gets written is the sheet the shop confirmed, and a
 * file that changed underneath the confirmation is refused instead of applied.
 */
import {
  buildMenuImportTemplate,
  planMenuImport,
  type MenuImportCatalogSnapshot,
  type MenuImportCounts,
  type MenuImportPlan,
  type MenuImportRowPlan,
  type NumberingMode,
} from '@packages/domain-catalog';
import { Identifier } from '@packages/shared-kernel';
import type {
  MenuImportCatalogReader,
  MenuImportChangeSet,
  MenuImportCreate,
  MenuImportOutcomeRow,
  MenuImportSourceReader,
  MenuImportStockPort,
  MenuImportUpdate,
  MenuImportWriter,
  MenuTemplateFile,
  MenuTemplateWriter,
} from './ports';

/** Raised when the uploaded file cannot be used. */
export class MenuImportError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  public constructor(code: string, message: string, statusCode = 422) {
    super(message);
    this.name = 'MenuImportError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface MenuImportPreviewInput {
  readonly companyId: string;
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly locale: 'ar' | 'en';
  readonly numbering: NumberingMode;
  /** Whether this deployment will apply the sheet's quantity to stock. */
  readonly applyQuantityToStock: boolean;
}

export interface MenuImportPreviewResult {
  readonly fileName: string;
  readonly sheetHash: string;
  readonly singleSheet: boolean;
  readonly plan: MenuImportPlan;
  readonly counts: MenuImportCounts;
  /** True when committing this file would write something. */
  readonly importable: boolean;
}

/** Reads the file and plans it. Shared by preview and commit so they cannot diverge. */
async function prepare(
  source: MenuImportSourceReader,
  catalogReader: MenuImportCatalogReader,
  input: MenuImportPreviewInput,
): Promise<{ plan: MenuImportPlan; sheetHash: string; fileName: string; singleSheet: boolean }> {
  const sheet = await source.read(input.bytes, input.fileName);
  const catalog = await catalogReader.snapshot(input.companyId);
  const plan = planMenuImport({
    rows: sheet.rows,
    catalog,
    locale: input.locale,
    numbering: input.numbering,
    applyQuantityToStock: input.applyQuantityToStock,
  });
  return { plan, sheetHash: sheet.sheetHash, fileName: sheet.fileName, singleSheet: sheet.singleSheet };
}

/** Reads an uploaded sheet and says what would happen, without writing anything. */
export class PreviewMenuImportUseCase {
  public constructor(
    private readonly source: MenuImportSourceReader,
    private readonly catalogReader: MenuImportCatalogReader,
  ) {}

  public async execute(input: MenuImportPreviewInput): Promise<MenuImportPreviewResult> {
    const { plan, sheetHash, fileName, singleSheet } = await prepare(this.source, this.catalogReader, input);
    return {
      fileName,
      sheetHash,
      singleSheet,
      plan,
      counts: plan.counts,
      importable: plan.issues.length === 0 && plan.counts.create + plan.counts.update > 0,
    };
  }
}

export interface MenuImportCommitInput extends MenuImportPreviewInput {
  /** The hash the preview returned. A mismatch means the file changed. */
  readonly confirmedSheetHash: string;
  readonly importedBy: string;
}

export interface MenuImportCommitResult {
  readonly sheetHash: string;
  readonly created: number;
  readonly updated: number;
  readonly skipped: number;
  readonly failed: number;
  readonly rows: readonly MenuImportOutcomeRow[];
  /** Whether the sheet's quantity was recorded as opening stock. */
  readonly quantityApplied: boolean;
}

/** Turns a plan into the change set the writer applies. */
export function buildChangeSet(
  companyId: string,
  plan: MenuImportPlan,
  ids: { generate(): string } = Identifier,
): MenuImportChangeSet {
  const creates: MenuImportCreate[] = [];
  const updates: MenuImportUpdate[] = [];
  const skipped: { rowNumber: number; code: string }[] = [];

  for (const row of plan.rows) {
    if (row.action === 'error' || row.action === 'skip') {
      skipped.push({ rowNumber: row.rowNumber, code: row.issues[0]?.code ?? 'SKIPPED' });
      continue;
    }
    const resolved = row.resolved;
    if (!resolved) {
      skipped.push({ rowNumber: row.rowNumber, code: 'UNRESOLVED' });
      continue;
    }
    if (row.action === 'create') {
      creates.push({
        productId: ids.generate(),
        name: resolved.productName,
        description: resolved.variantName ?? '',
        categoryId: resolved.categoryId,
        unitId: resolved.unitId,
        variantId: ids.generate(),
        sku: resolved.sku,
        barcode: resolved.barcode,
        attributes: resolved.attributes,
        pricePiasters: resolved.salePricePiasters,
        costPiasters: resolved.purchasePricePiasters,
        taxCategoryId: resolved.taxCategoryId,
        quantity: resolved.quantity,
      });
      continue;
    }
    // An update touches only the fields the plan says change, so a blank cell in
    // the sheet cannot blank a value in the catalog.
    const update: Record<string, unknown> = {
      productId: row.matchedProductId,
      variantId: row.matchedVariantId ?? null,
    };
    for (const change of row.changes) {
      switch (change.field) {
        case 'salePrice':
          update.pricePiasters = resolved.salePricePiasters;
          break;
        case 'purchasePrice':
          update.costPiasters = resolved.purchasePricePiasters;
          break;
        case 'itemCode':
          update.sku = resolved.sku;
          break;
        case 'barcode':
          update.barcode = resolved.barcode;
          break;
        case 'category':
          update.categoryId = resolved.categoryId;
          break;
        case 'taxCategory':
          update.taxCategoryId = resolved.taxCategoryId;
          break;
        case 'name':
          update.name = resolved.productName;
          break;
        case 'unit':
          // The unit lives on the product, not the variant; the adapter resolves it.
          update.unitId = resolved.unitId;
          break;
      }
    }
    updates.push(update as unknown as MenuImportUpdate);
  }

  return { companyId, creates, updates, skipped };
}

/** Applies the confirmed sheet, atomically, and reports what happened. */
export class CommitMenuImportUseCase {
  public constructor(
    private readonly source: MenuImportSourceReader,
    private readonly catalogReader: MenuImportCatalogReader,
    private readonly writer: MenuImportWriter,
    private readonly stock?: MenuImportStockPort,
    private readonly ids: { generate(): string } = Identifier,
  ) {}

  public async execute(input: MenuImportCommitInput): Promise<MenuImportCommitResult> {
    const { plan, sheetHash } = await prepare(this.source, this.catalogReader, input);

    if (plan.issues.length > 0) {
      throw new MenuImportError(
        'MENU_IMPORT_SHEET_UNREADABLE',
        plan.issues.map((issue) => issue.message[input.locale]).join(' '),
      );
    }
    if (sheetHash !== input.confirmedSheetHash) {
      // The shop confirmed a preview of one file and is now committing another.
      // Writing it would import rows nobody looked at.
      throw new MenuImportError(
        'MENU_IMPORT_SHEET_CHANGED',
        'The file changed after it was previewed. Upload it again and confirm the new preview.',
        409,
      );
    }

    const changeSet = buildChangeSet(input.companyId, plan, this.ids);
    const rows: MenuImportOutcomeRow[] = plan.rows.map((row: MenuImportRowPlan) => ({
      rowNumber: row.rowNumber,
      action: row.action,
      productName: row.productName,
    }));

    if (changeSet.creates.length > 0 || changeSet.updates.length > 0) {
      await this.writer.apply(changeSet);
    }

    let quantityApplied = false;
    if (this.stock && input.applyQuantityToStock && changeSet.creates.length > 0) {
      await this.stock.recordOpeningStock({
        companyId: input.companyId,
        lines: changeSet.creates.map((create) => ({
          productId: create.productId,
          variantId: create.variantId,
          quantity: create.quantity,
        })),
      });
      quantityApplied = true;
    }

    return {
      sheetHash,
      created: changeSet.creates.length,
      updated: changeSet.updates.length,
      skipped: plan.counts.skip,
      failed: plan.counts.error,
      rows,
      quantityApplied,
    };
  }
}

export interface MenuTemplateInput {
  readonly companyId: string;
  readonly locale: 'ar' | 'en';
}

/**
 * Builds the downloadable template from the shop's own catalog.
 *
 * The accepted values are the shop's units, categories and tax categories, which
 * is why this reads the catalog rather than returning a fixed file.
 */
export class GetMenuImportTemplateUseCase {
  public constructor(
    private readonly catalogReader: MenuImportCatalogReader,
    private readonly writer: MenuTemplateWriter,
  ) {}

  public async execute(input: MenuTemplateInput): Promise<MenuTemplateFile> {
    const catalog = await this.catalogReader.snapshot(input.companyId);
    const sheets = buildMenuImportTemplate({
      locale: input.locale,
      catalog: {
        units: catalog.units.map((unit) => ({ name: unit.name, abbreviation: unit.abbreviation })),
        categories: catalog.categories.map((category) => ({ name: category.name })),
        taxCategories: catalog.taxCategories.map((tax) => ({ name: tax.name })),
      },
    });
    return this.writer.write(sheets);
  }
}
