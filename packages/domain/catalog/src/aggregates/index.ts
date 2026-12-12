import { Identifier } from '@packages/shared-kernel';
import {
  ProductVariant,
  ProductVariantProps,
  BundleComponent,
  BundleComponentProps,
  UnitOfMeasure,
} from '../entities';

export type ProductType = 'simple' | 'variant' | 'bundle';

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
  imageUrl: string | null;
  baseUnitId: string | null;
  productType: ProductType;
  isBundle: boolean;
  isSerialized: boolean;
  requiresBatchTracking: boolean;
  isDeleted: boolean;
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
