import { NextRequest, NextResponse } from 'next/server';
import { serializeProduct } from '../serialize';
import { GetProductQueryUseCase, UpdateProductUseCase } from '@packages/application-catalog';
import { ProductImage } from '@packages/domain-catalog';
import { assertCatalogPermission } from '../../../../../lib/catalog-permissions';
import { handleApiError, ValidationError } from '../../../../../lib/errors';
import {
  MongoCategoryRepository,
  MongoProductRepository,
} from '../../../../../lib/mongo-catalog-repository';
import { getCompanyId } from '../../../../../lib/auth';


function resolveCompanyId(request: NextRequest): string {
  // 401 when there is no verified tenant token; never a default company.
  return getCompanyId(request);
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.view');

    const { id } = await context.params;
    const companyId = resolveCompanyId(request);

    const useCase = new GetProductQueryUseCase(new MongoProductRepository());
    const product = await useCase.execute({ companyId, productId: id });

    return NextResponse.json({ success: true, data: serializeProduct(product) }, { status: 200 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.edit');

    const { id } = await context.params;
    const companyId = resolveCompanyId(request);
    const payload = await request.json();

    // The kind of item and the flags that say how it is sold are set when the item
    // is created, because stock, batches and serial numbers already exist against
    // them by the time anyone edits it. A PATCH that carried them used to drop them
    // without a word; it now says so instead, and says what to do.
    const immutable = ['productType', 'isSerialized', 'requiresBatchTracking', 'baseUnitId'];
    const asked = immutable.filter((field) =>
      Object.prototype.hasOwnProperty.call(payload, field),
    );
    if (asked.length > 0) {
      throw new ValidationError(
        `${asked.join(', ')}: a product's kind and stock-tracking flags cannot be changed after it exists; create a new product with the kind you need`,
      );
    }

    const productRepo = new MongoProductRepository();
    const categoryRepo = new MongoCategoryRepository();
    const useCase = new UpdateProductUseCase(productRepo, categoryRepo);

    // `imageUrl: null` removes the picture; leaving the field out keeps it.
    let imageUrl: string | null | undefined;
    if (Object.prototype.hasOwnProperty.call(payload, 'imageUrl')) {
      const image = ProductImage.parse(payload.imageUrl);
      if (!image.ok) {
        throw new ValidationError(`imageUrl: ${image.reason}`);
      }
      imageUrl = image.image.value;
    }

    const product = await useCase.execute({
      companyId,
      productId: id,
      name: payload.name,
      description: payload.description,
      categoryId: payload.categoryId ?? undefined,
      imageUrl,
    });

    return NextResponse.json({ success: true, data: serializeProduct(product) }, { status: 200 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
