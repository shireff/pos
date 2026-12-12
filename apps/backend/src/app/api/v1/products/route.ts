import { NextRequest, NextResponse } from 'next/server';
import { serializeProduct } from './serialize';
import { CreateProductUseCase, ListProductsQueryUseCase } from '@packages/application-catalog';
import { PRODUCT_TYPES, ProductImage, type ProductType } from '@packages/domain-catalog';
import { assertCatalogPermission } from '../../../../lib/catalog-permissions';
import { BodyTenantMismatchError, handleApiError, ValidationError } from '../../../../lib/errors';
import {
  MongoCategoryRepository,
  MongoProductRepository,
  MongoUnitRepository,
} from '../../../../lib/mongo-catalog-repository';
import { getCompanyId } from '../../../../lib/auth';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.view');

    const url = new URL(request.url);
    // The company comes from the verified token; a ?companyId= override would
    // let any caller page through another tenant's catalog.
    const companyId = getCompanyId(request);
    const status =
      (url.searchParams.get('status') as 'active' | 'archived' | 'all' | null) ?? 'active';
    const search = url.searchParams.get('search') ?? undefined;
    const sortBy =
      (url.searchParams.get('sortBy') as 'name' | 'price' | 'createdAt' | null) ?? 'name';
    const limit = Number(url.searchParams.get('limit') ?? '50');
    const offset = Number(url.searchParams.get('offset') ?? '0');

    const useCase = new ListProductsQueryUseCase(new MongoProductRepository());
    const result = await useCase.execute({ companyId, status, search, sortBy, limit, offset });

    return NextResponse.json(
      {
        success: true,
        data: {
          items: result.items.map(serializeProduct),
          total: result.total,
          limit,
          offset,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

/** A refusal that names the field it is about. */
function fieldError(field: string, problem: string): ValidationError {
  return new ValidationError(`${field}: ${problem}`);
}

function readBoolean(body: Record<string, unknown>, field: string): boolean | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw fieldError(field, 'true or false');
  return value;
}

function readProductType(body: Record<string, unknown>): ProductType | undefined {
  const value = body.productType;
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !(PRODUCT_TYPES as readonly string[]).includes(value)) {
    throw fieldError('productType', `one of ${PRODUCT_TYPES.join(', ')}`);
  }
  return value as ProductType;
}

function readBaseUnitId(body: Record<string, unknown>): string | null {
  const value = body.baseUnitId;
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw fieldError('baseUnitId', 'the id of a unit this shop has, or leave it out');
  }
  return value;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.create');

    const companyId = getCompanyId(request);

    const payload = (await request.json()) as Record<string, unknown>;

    // The tenant a product is created in comes from the verified token. A body
    // field that names another company is refused rather than overridden: it is
    // either a client bug or a cross-tenant write, and both deserve a loud 403.
    if (typeof payload.companyId === 'string' && payload.companyId !== companyId) {
      throw new BodyTenantMismatchError();
    }

    const name = (payload.name ?? {}) as { ar?: unknown; en?: unknown };
    const nameAr = typeof name.ar === 'string' ? name.ar.trim() : '';
    const nameEn = typeof name.en === 'string' ? name.en.trim() : '';
    if (!nameAr && !nameEn) {
      throw fieldError('name.ar', 'the product needs a name (name.ar, or name.en when the shop has no Arabic name)');
    }

    const productType = readProductType(payload);
    const isSerialized = readBoolean(payload, 'isSerialized');
    const requiresBatchTracking = readBoolean(payload, 'requiresBatchTracking');
    const baseUnitId = readBaseUnitId(payload);

    // The four fields below decide how an item is sold, and the route used to drop
    // all four: a pharmacy's medicine came back as a plain item with no batch and a
    // phone shop's handset as a plain item with no serial. They are now carried
    // through, checked against the product model, and read back after the write.
    //
    // A serialised item is the one case where the type and the flag must agree,
    // because both are printed and both are read by the till: a product labelled
    // `serialized` with no serial flag would sell a handset as an anonymous unit.
    const type = productType ?? (isSerialized === true ? 'serialized' : undefined);
    if (type === 'serialized' && isSerialized !== true) {
      throw fieldError('isSerialized', 'a serialised product needs isSerialized: true');
    }
    if (isSerialized === true && type !== 'serialized') {
      throw fieldError('productType', `isSerialized is true, so productType must be serialized, not ${type}`);
    }
    if (type === 'batch' && requiresBatchTracking !== true) {
      throw fieldError('requiresBatchTracking', 'a batch-tracked product needs requiresBatchTracking: true');
    }

    const unitRepo = new MongoUnitRepository();
    if (baseUnitId && !(await unitRepo.findById(baseUnitId, companyId))) {
      throw fieldError('baseUnitId', 'no unit with this id in this shop; create the unit first or leave it out');
    }

    const productRepo = new MongoProductRepository();
    const categoryRepo = new MongoCategoryRepository();
    const useCase = new CreateProductUseCase(productRepo, categoryRepo);

    // The picture is validated here, at the boundary: an item's image is rendered
    // by every till and every catalog screen, so the shape it may take is decided
    // once rather than trusted from the client (ProductImage).
    const image = ProductImage.parse(payload.imageUrl as string | null | undefined);
    if (!image.ok) {
      throw new ValidationError(`imageUrl: ${image.reason}`);
    }

    const product = await useCase.execute({
      companyId,
      // The domain keeps one name string, and the list sorts on it; the request
      // carries the localized pair the catalog screen collects. The Arabic name is
      // the shop's own, so that is the one the product keeps.
      name: nameAr || nameEn,
      description: typeof payload.description === 'string' ? payload.description : undefined,
      categoryId: typeof payload.categoryId === 'string' ? payload.categoryId : null,
      imageUrl: image.image.value,
      // The API accepts a sku and two prices; the use case used to drop them, so a
      // product was saved with no code, no price and no variant to sell.
      sku: typeof payload.sku === 'string' ? payload.sku : undefined,
      sellingPricePiasters:
        typeof payload.sellingPrice === 'number' ? payload.sellingPrice : undefined,
      costPricePiasters:
        typeof payload.costPrice === 'number' ? payload.costPrice : undefined,
      baseUnitId,
      productType: type,
      isSerialized,
      requiresBatchTracking,
    });

    // Read back what was stored, and refuse if it is not what was asked for.
    //
    // This is the loud half of the fix. A write path that silently drops the item's
    // kind is worse than one that refuses: the shop only finds out when a handset
    // is sold with no serial number, or a medicine with no batch. The stored
    // document, not the request, is what the till will read.
    const stored = await productRepo.findById(product.id, companyId);
    const fields = ['productType', 'isSerialized', 'requiresBatchTracking', 'baseUnitId'] as const;
    const dropped = fields.filter((field) => (stored ? stored[field] : undefined) !== product[field]);
    if (!stored || dropped.length > 0) {
      throw new ValidationError(
        `${dropped.length > 0 ? dropped.join(', ') : 'the product'}: the shop asked for this and the stored product does not carry it, so the item would be sold as a plain one`,
      );
    }

    return NextResponse.json({ success: true, data: serializeProduct(stored) }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
