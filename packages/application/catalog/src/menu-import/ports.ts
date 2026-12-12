/**
 * What the menu import needs from the outside world.
 *
 * Four ports, each with one job, so the use cases below are pure orchestration:
 * something reads the uploaded file, something reads the shop's catalog,
 * something writes the change set atomically, and (optionally) something records
 * the opening stock the sheet carries.
 *
 * `MenuImportWriter.apply` is deliberately all-or-nothing. A menu import that
 * writes 120 of 140 products and then fails leaves the shop with a catalog
 * nobody can reason about: some prices new, some old, no way to tell which. The
 * adapter either commits the whole change set or none of it.
 */
import type {
  MenuImportCatalogSnapshot,
  MenuImportRowPlan,
  MenuTemplateSheet,
  SheetRows,
} from '@packages/domain-catalog';

/** A file the shop uploaded, already turned into rows. */
export interface MenuImportSheet {
  /** Rows of the first sheet, header included. */
  readonly rows: SheetRows;
  /** A stable hash of the uploaded bytes, so a commit can prove it is the same file. */
  readonly sheetHash: string;
  readonly fileName: string;
  /** True when the file was a CSV, which has no second sheet to check values against. */
  readonly singleSheet: boolean;
}

/** Reads an uploaded workbook or CSV into rows. */
export interface MenuImportSourceReader {
  read(bytes: Uint8Array, fileName: string): Promise<MenuImportSheet>;
}

/** Reads what the shop already has, for matching and for the accepted values sheet. */
export interface MenuImportCatalogReader {
  snapshot(companyId: string): Promise<MenuImportCatalogSnapshot>;
}

/** One product to create. */
export interface MenuImportCreate {
  readonly productId: string;
  readonly name: string;
  readonly description: string;
  readonly categoryId: string | null;
  readonly unitId: string | null;
  readonly variantId: string;
  readonly sku: string;
  readonly barcode: string | null;
  readonly attributes: Readonly<Record<string, string>>;
  readonly pricePiasters: number;
  /** Zero means the cost is unknown, not free (see domain-catalog pricing/cost). */
  readonly costPiasters: number;
  readonly taxCategoryId: string | null;
  readonly quantity: number;
}

/** One existing product to change. Only the fields in `changes` are touched. */
export interface MenuImportUpdate {
  readonly productId: string;
  readonly variantId: string | null;
  readonly name?: string;
  readonly pricePiasters?: number;
  readonly costPiasters?: number;
  readonly sku?: string;
  readonly barcode?: string;
  readonly categoryId?: string | null;
  readonly taxCategoryId?: string | null;
}

/** Everything one commit writes. */
export interface MenuImportChangeSet {
  readonly companyId: string;
  readonly creates: readonly MenuImportCreate[];
  readonly updates: readonly MenuImportUpdate[];
  /** Rows that were not written, with the reason, for the audit trail. */
  readonly skipped: readonly { readonly rowNumber: number; readonly code: string }[];
}

/** Applies a change set atomically. */
export interface MenuImportWriter {
  apply(changeSet: MenuImportChangeSet): Promise<void>;
}

/** Records the opening stock a menu sheet carries, when the caller has that lane. */
export interface MenuImportStockPort {
  recordOpeningStock(input: {
    readonly companyId: string;
    readonly lines: readonly { readonly productId: string; readonly variantId: string; readonly quantity: number }[];
  }): Promise<void>;
}

/** A sheet set turned into bytes, ready to download. */
export interface MenuTemplateFile {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly contentType: string;
}

/** Turns the template's sheets into a file. */
export interface MenuTemplateWriter {
  write(sheets: readonly MenuTemplateSheet[]): MenuTemplateFile;
}

/** A row's outcome as the report shows it. */
export interface MenuImportOutcomeRow {
  readonly rowNumber: number;
  readonly action: MenuImportRowPlan['action'];
  readonly productName: string | null;
}
