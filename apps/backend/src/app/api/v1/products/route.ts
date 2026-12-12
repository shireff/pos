import { NextRequest, NextResponse } from 'next/server';
import { serializeProduct } from './serialize';
import { CreateProductUseCase, ListProductsQueryUseCase } from '@packages/application-catalog';
import { ProductImage } from '@packages/domain-catalog';
import { assertCatalogPermission } from '../../../../lib/catalog-permissions';
import { BodyTenantMismatchError, handleApiError, ValidationError } from '../../../../lib/errors';
import {
  MongoCategoryRepository,
  MongoProductRepository,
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

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.create');

    const companyId = getCompanyId(request);

    const payload = await request.json();

    // The tenant a product is created in comes from the verified token. A body
    // field that names another company is refused rather than overridden: it is
    // either a client bug or a cross-tenant write, and both deserve a loud 403.
    if (typeof payload.companyId === 'string' && payload.companyId !== companyId) {
      throw new BodyTenantMismatchError();
    }

    const productRepo = new MongoProductRepository();
    const categoryRepo = new MongoCategoryRepository();
    const useCase = new CreateProductUseCase(productRepo, categoryRepo);

    // The picture is validated here, at the boundary: an item's image is rendered
    // by every till and every catalog screen, so the shape it may take is decided
    // once rather than trusted from the client (ProductImage).
    const image = ProductImage.parse(payload.imageUrl);
    if (!image.ok) {
      throw new ValidationError(`imageUrl: ${image.reason}`);
    }

    const product = await useCase.execute({
      companyId,
      // The domain keeps one name string, and the list sorts on it; the request
      // carries the localized pair the catalog screen collects. The Arabic name is
      // the shop's own, so that is the one the product keeps.
      name: payload.name.ar ?? payload.name.en,
      description: payload.description,
      categoryId: payload.categoryId ?? null,
      imageUrl: image.image.value,
      // The API accepts a sku and two prices; the use case used to drop them, so a
      // product was saved with no code, no price and no variant to sell.
      sku: payload.sku,
      sellingPricePiasters: payload.sellingPrice,
      costPricePiasters: payload.costPrice,
    });

    return NextResponse.json({ success: true, data: serializeProduct(product) }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
