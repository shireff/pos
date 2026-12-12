import { Product } from '@packages/domain-catalog';
import { Category, UnitOfMeasure } from '@packages/domain-catalog';

export interface ProductRepository {
  findById(id: string, companyId: string): Promise<Product | null>;
  findByBarcode(barcode: string, companyId: string): Promise<Product | null>;
  findAll(
    companyId: string,
    filter?: { categoryId?: string; isDeleted?: boolean },
  ): Promise<Product[]>;
  save(product: Product): Promise<void>;
  isBarcodeUnique(barcode: string, companyId: string, excludeVariantId?: string): Promise<boolean>;
  /** Optional — required only by purchasing integration (Phase 08). */
  hasOpenPurchaseOrderLines?(productId: string, companyId: string): Promise<boolean>;
  /**
   * The next sku for a company, when the caller did not supply one. The catalog
   * screen does not ask for a sku, and a product row without one cannot be saved
   * (the schema requires it) and cannot be sold (the sale path speaks variants).
   */
  nextSku?(companyId: string): Promise<string>;
}

export interface CategoryRepository {
  findById(id: string, companyId: string): Promise<Category | null>;
  findAll(companyId: string): Promise<Category[]>;
  findChildren(parentId: string | null, companyId: string): Promise<Category[]>;
  findByPath(pathPrefix: string, companyId: string): Promise<Category[]>;
  hasActiveProducts(categoryId: string, companyId: string): Promise<boolean>;
  save(category: Category): Promise<void>;
  saveAll(categories: Category[]): Promise<void>;
}

export interface CompanyUnitRepository {
  findById(id: string, companyId: string): Promise<UnitOfMeasure | null>;
  findAll(companyId: string): Promise<UnitOfMeasure[]>;
  existsByAbbreviation(
    abbreviation: string,
    companyId: string,
    excludeId?: string,
  ): Promise<boolean>;
  hasActiveProductReferences(unitId: string, companyId: string): Promise<boolean>;
  save(unit: UnitOfMeasure): Promise<void>;
}

export interface UnitOfMeasureRepository {
  findByProduct(productId: string): Promise<UnitOfMeasure[]>;
  save(unit: UnitOfMeasure): Promise<void>;
}

// ─── Tax exemption (Phase 11 extension) ──────────────────────────────────────

import type { SettingValue } from '@packages/domain-settings';

/**
 * Reads a setting for a tenant, already resolved across the three layers.
 *
 * Declared here rather than importing the settings infrastructure, so the
 * catalog lane does not depend on how settings happen to be stored.
 */
export interface SettingReader {
  readSetting(
    key: string,
    companyId: string,
    branchId?: string | null,
  ): Promise<{ value: SettingValue; source: string }>;
}

/**
 * Where a tax-exemption change is recorded.
 *
 * A shop has to be able to answer "who marked this exempt, when, and under
 * which category" long after the fact, so the audit entry is a required
 * collaborator of the use case, not something a route remembers to add.
 */
export interface TaxExemptionAuditPort {
  record(entry: {
    companyId: string;
    productId: string;
    action: 'tax_exemption_set' | 'tax_exemption_cleared';
    actorUserId: string;
    market: 'EG' | 'SA' | null;
    entryCode: string | null;
    treatment: 'exempt' | 'zero_rated' | null;
    effectiveFrom: string | null;
    at: string;
  }): Promise<void>;
}
