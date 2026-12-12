import { Identifier } from '@packages/shared-kernel';
import type { ExemptionTreatment, TaxMarket } from '@packages/domain-tax';
import {
  ProductVariant,
  ProductVariantProps,
  BundleComponent,
  BundleComponentProps,
  UnitOfMeasure,
} from '../entities';

/**
 * The kinds of item a shop sells.
 *
 * `batch` is an item whose stock is held in lots (medicine, food with an expiry);
 * `serialized` is an item sold by a unique number (a handset, an appliance). They
 * are part of the type list rather than a private convention of one screen: the
 * collection validator, the API and the till all read the same five strings, so a
 * shop cannot create an item the rest of the system has never heard of.
 */
export const PRODUCT_TYPES = ['simple', 'variant', 'bundle', 'batch', 'serialized'] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

/**
 * A product's tax exemption, as the shop chose it.
 *
 * Held as one value rather than four loose columns so it cannot be half-set:
 * an entry code with no market, or a treatment with no provision, would print a
 * statement nobody can defend. `effectiveFrom` is when it starts applying to
 * sales; it never reaches backwards into an invoice already issued.
 */
export interface ProductTaxExemption {
  readonly market: TaxMarket;
  /** Code of the schedule entry, e.g. `eg-exempt-19`. */
  readonly entryCode: string;
  readonly treatment: ExemptionTreatment;
  /** ISO instant from which new sales apply the exemption. */
  readonly effectiveFrom: string;
  readonly setByUserId: string;
  readonly setAt: string;
}

export interface ProductProps {
  id: string;
  companyId: string;
  categoryId: string | null;
  name: string;
  description: string;
  /**
   * The item's picture, as the till shows it: an https URL, or a data URI when the
   * device has no upload path (offline-first, so a shop can photograph an item and
   * sell it without a server round trip). Null when the item has no picture.
   */
  /** Optional: a product created before an image was attached has none. */
  imageUrl?: string | null;
  baseUnitId: string | null;
  productType: ProductType;
  isBundle: boolean;
  isSerialized: boolean;
  requiresBatchTracking: boolean;
  isDeleted: boolean;
  taxExemption?: ProductTaxExemption | null;
  createdAt: string;
  updatedAt: string;
}

export class Product {
  public readonly id: string;
  public readonly companyId: string;
  private _categoryId: string | null;
  private _name: string;
  private _description: string;
  private _imageUrl: string | null;
  private _baseUnitId: string | null;
  public readonly productType: ProductType;
  public readonly isBundle: boolean;
  public readonly isSerialized: boolean;
  public readonly requiresBatchTracking: boolean;
  private _isDeleted: boolean;
  private _taxExemption: ProductTaxExemption | null;
  public readonly createdAt: string;
  private _updatedAt: string;

  private _variants: ProductVariant[] = [];
  private _units: UnitOfMeasure[] = [];
  private _bundleComponents: BundleComponent[] = [];

  private constructor(props: ProductProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this._categoryId = props.categoryId;
    this._name = props.name;
    this._description = props.description;
    this._imageUrl = props.imageUrl ?? null;
    this._baseUnitId = props.baseUnitId;
    this.productType = props.productType;
    this.isBundle = props.isBundle;
    this.isSerialized = props.isSerialized;
    this.requiresBatchTracking = props.requiresBatchTracking;
    this._isDeleted = props.isDeleted;
    this._taxExemption = props.taxExemption ?? null;
    this.createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
  }

  public static create(
    props: Omit<ProductProps, 'id' | 'isDeleted' | 'createdAt' | 'updatedAt'>,
  ): Product {
    const now = new Date().toISOString();
    return new Product({
      id: Identifier.generate(),
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
      ...props,
    });
  }

  public static reconstitute(
    props: ProductProps,
    variants: ProductVariantProps[],
    unitProps: Array<{
      id: string;
      productId: string;
      unitName: string;
      conversionFactorToBase: number;
    }>,
    bundleProps: BundleComponentProps[],
  ): Product {
    const p = new Product(props);
    p._variants = variants.map((v) => ProductVariant.reconstitute(v));
    p._units = unitProps.map((u) => UnitOfMeasure.reconstitute(u));
    p._bundleComponents = bundleProps.map((b) => BundleComponent.reconstitute(b));
    return p;
  }

  public get name(): string {
    return this._name;
  }
  public get description(): string {
    return this._description;
  }
  public get imageUrl(): string | null {
    return this._imageUrl;
  }
  public get categoryId(): string | null {
    return this._categoryId;
  }
  public get baseUnitId(): string | null {
    return this._baseUnitId;
  }
  public get isDeleted(): boolean {
    return this._isDeleted;
  }
  public get taxExemption(): ProductTaxExemption | null {
    return this._taxExemption;
  }

  /**
   * Marks the product exempt under one schedule entry.
   *
   * The caller has already checked that the tenant's market owns this entry and
   * that the exemption switch is on for the tenant; this method only refuses a
   * record that could not be printed as a statement. It takes effect from now
   * for new sales and never rewrites a sale already recorded.
   */
  public markTaxExempt(input: {
    market: TaxMarket;
    entryCode: string;
    treatment: ExemptionTreatment;
    setByUserId: string;
    effectiveFrom?: string;
  }): void {
    if (!input.entryCode.trim()) throw new Error('A tax exemption needs a schedule entry');
    if (input.treatment !== 'exempt' && input.treatment !== 'zero_rated')
      throw new Error('A tax exemption is either exempt or zero-rated');
    const now = new Date().toISOString();
    const effectiveFrom = input.effectiveFrom ?? now;
    if (Number.isNaN(Date.parse(effectiveFrom)))
      throw new Error('Tax exemption effectiveFrom must be an ISO instant');
    this._taxExemption = {
      market: input.market,
      entryCode: input.entryCode,
      treatment: input.treatment,
      effectiveFrom,
      setByUserId: input.setByUserId,
      setAt: now,
    };
    this._updatedAt = now;
  }

  /** Removes the exemption. Sales already recorded keep the treatment they recorded. */
  public clearTaxExemption(): void {
    this._taxExemption = null;
    this._updatedAt = new Date().toISOString();
  }
  public get updatedAt(): string {
    return this._updatedAt;
  }
  public get variants(): readonly ProductVariant[] {
    return this._variants;
  }
  public get units(): readonly UnitOfMeasure[] {
    return this._units;
  }
  public get bundleComponents(): readonly BundleComponent[] {
    return this._bundleComponents;
  }

  public update(
    fields: Partial<Pick<ProductProps, 'name' | 'description' | 'categoryId' | 'imageUrl'>>,
  ): void {
    if (fields.name !== undefined) this._name = fields.name;
    if (fields.description !== undefined) this._description = fields.description;
    if (fields.categoryId !== undefined) this._categoryId = fields.categoryId;
    if (fields.imageUrl !== undefined) this._imageUrl = fields.imageUrl;
    this._updatedAt = new Date().toISOString();
  }

  public addVariant(
    variantProps: Omit<ProductVariantProps, 'id' | 'isDeleted' | 'productId'>,
  ): ProductVariant {
    const variant = ProductVariant.create({ ...variantProps, productId: this.id });
    this._variants.push(variant);
    this._updatedAt = new Date().toISOString();
    return variant;
  }

  /**
   * Changes one of the product's variants.
   *
   * A variant is reached through its product: the repository saves the product and
   * writes its variants with it, so a variant edited on its own would be a change
   * nothing stores.
   */
  public updateVariant(
    variantId: string,
    fields: { pricePiasters?: number; costPiasters?: number; attributes?: Record<string, string> },
  ): ProductVariant {
    const variant = this._variants.find((v) => v.id === variantId && !v.isDeleted);
    if (!variant) throw new Error(`Variant ${variantId} is not one of this product's variants`);
    if (fields.pricePiasters !== undefined) variant.updatePrice(fields.pricePiasters);
    if (fields.costPiasters !== undefined) variant.updateCost(fields.costPiasters);
    if (fields.attributes !== undefined) variant.setAttributes(fields.attributes);
    this._updatedAt = new Date().toISOString();
    return variant;
  }

  public addUnit(unitName: string, conversionFactorToBase: number): UnitOfMeasure {
    const unit = UnitOfMeasure.create({ productId: this.id, unitName, conversionFactorToBase });
    this._units.push(unit);
    return unit;
  }

  public addBundleComponent(componentVariantId: string, quantity: number): void {
    if (!this.isBundle) throw new Error('Cannot add bundle component to a non-bundle product');
    const component = BundleComponent.create({
      bundleVariantId: this.id,
      componentVariantId,
      quantity,
    });
    this._bundleComponents.push(component);
    this._updatedAt = new Date().toISOString();
  }

  public archive(): void {
    this._isDeleted = true;
    this._updatedAt = new Date().toISOString();
  }
}

/**
 * ProductImage — what may be stored as an item's picture.
 *
 * Two shapes are accepted, because a shop has two situations: an https URL when
 * the picture lives somewhere, and a data URI when the till photographed the item
 * offline and has nowhere to upload it. Nothing else is: a `javascript:` URI in an
 * image field is a script waiting for the screen that renders it.
 */
export class ProductImage {
  /** 512 KB of base64: a phone photo compressed for a till screen, not a raw camera file. */
  public static readonly MAX_DATA_URI_LENGTH = 512_000;

  private constructor(public readonly value: string | null) {}

  public static parse(raw: string | null | undefined): { ok: true; image: ProductImage } | { ok: false; reason: string } {
    if (raw === null || raw === undefined || raw.trim().length === 0) {
      return { ok: true, image: new ProductImage(null) };
    }

    const value = raw.trim();

    if (value.startsWith('data:')) {
      if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(value)) {
        return { ok: false, reason: 'a data URI must be a base64-encoded image' };
      }
      if (value.length > ProductImage.MAX_DATA_URI_LENGTH) {
        return { ok: false, reason: 'the image is too large; compress it below 512 KB' };
      }
      return { ok: true, image: new ProductImage(value) };
    }

    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      return { ok: false, reason: 'the image must be an http(s) URL or an image data URI' };
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, reason: 'the image URL must be http or https' };
    }
    return { ok: true, image: new ProductImage(value) };
  }
}
