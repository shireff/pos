import { DomainEventBase } from '@packages/shared-kernel';

export class ProductCreated extends DomainEventBase {
  public readonly companyId: string;
  public readonly name: string;
  public readonly productType: string;

  public constructor(props: {
    productId: string;
    companyId: string;
    name: string;
    productType: string;
  }) {
    super(props.productId, 'Product');
    this.companyId = props.companyId;
    this.name = props.name;
    this.productType = props.productType;
  }
}

export class ProductUpdated extends DomainEventBase {
  public readonly companyId: string;
  public readonly changedFields: string[];

  public constructor(props: { productId: string; companyId: string; changedFields: string[] }) {
    super(props.productId, 'Product');
    this.companyId = props.companyId;
    this.changedFields = props.changedFields;
  }
}

export class ProductArchived extends DomainEventBase {
  public readonly companyId: string;

  public constructor(props: { productId: string; companyId: string }) {
    super(props.productId, 'Product');
    this.companyId = props.companyId;
  }
}

export class ProductVariantPriceChanged extends DomainEventBase {
  public readonly companyId: string;
  public readonly variantId: string;
  public readonly oldPricePiasters: number;
  public readonly newPricePiasters: number;

  public constructor(props: {
    productId: string;
    companyId: string;
    variantId: string;
    oldPricePiasters: number;
    newPricePiasters: number;
  }) {
    super(props.productId, 'Product');
    this.companyId = props.companyId;
    this.variantId = props.variantId;
    this.oldPricePiasters = props.oldPricePiasters;
    this.newPricePiasters = props.newPricePiasters;
  }
}

export class BarcodeGenerated extends DomainEventBase {
  public readonly variantId: string;
  public readonly barcode: string;

  public constructor(props: { productId: string; variantId: string; barcode: string }) {
    super(props.productId, 'Product');
    this.variantId = props.variantId;
    this.barcode = props.barcode;
  }
}

// ─── Categories & Units (Phase 04) ──────────────────────────────────────────
// Named and shaped per docs/Event_Catalog.md §3. Both collections are Class B,
// so each event carries the identity of what changed; the per-field HLC detail
// travels in the sync payload, not in the domain event.

export class CategoryCreated extends DomainEventBase {
  public readonly companyId: string;
  public readonly parentId: string | null;

  public constructor(props: {
    categoryId: string;
    companyId: string;
    parentId: string | null;
  }) {
    super(props.categoryId, 'Category');
    this.companyId = props.companyId;
    this.parentId = props.parentId;
  }
}

export class CategoryUpdated extends DomainEventBase {
  public readonly companyId: string;
  public readonly changedFields: readonly string[];

  public constructor(props: {
    categoryId: string;
    companyId: string;
    changedFields: readonly string[];
  }) {
    super(props.categoryId, 'Category');
    this.companyId = props.companyId;
    this.changedFields = props.changedFields;
  }
}

export class CategoryDeleted extends DomainEventBase {
  public readonly companyId: string;
  /** How many categories the soft delete touched, including the archived subtree. */
  public readonly archivedCount: number;

  public constructor(props: {
    categoryId: string;
    companyId: string;
    archivedCount: number;
  }) {
    super(props.categoryId, 'Category');
    this.companyId = props.companyId;
    this.archivedCount = props.archivedCount;
  }
}

export class CategoryReordered extends DomainEventBase {
  public readonly companyId: string;
  public readonly parentId: string | null;
  public readonly sortOrder: number;

  public constructor(props: {
    categoryId: string;
    companyId: string;
    parentId: string | null;
    sortOrder: number;
  }) {
    super(props.categoryId, 'Category');
    this.companyId = props.companyId;
    this.parentId = props.parentId;
    this.sortOrder = props.sortOrder;
  }
}

export class UnitCreated extends DomainEventBase {
  public readonly companyId: string;
  public readonly abbreviation: string;

  public constructor(props: {
    unitId: string;
    companyId: string;
    abbreviation: string;
  }) {
    super(props.unitId, 'Unit');
    this.companyId = props.companyId;
    this.abbreviation = props.abbreviation;
  }
}

export class UnitUpdated extends DomainEventBase {
  public readonly companyId: string;
  public readonly changedFields: readonly string[];

  public constructor(props: {
    unitId: string;
    companyId: string;
    changedFields: readonly string[];
  }) {
    super(props.unitId, 'Unit');
    this.companyId = props.companyId;
    this.changedFields = props.changedFields;
  }
}
