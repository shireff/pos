import { NextRequest, NextResponse } from 'next/server';
import { AddVariantUseCase, UpdateVariantUseCase } from '@packages/application-catalog';
import { assertCatalogPermission } from '../../../../../../lib/catalog-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { MongoProductRepository } from '../../../../../../lib/mongo-catalog-repository';
import { getCompanyId } from '../../../../../../lib/auth';
import { getMongoDb } from '../../../../../../lib/cloud-db';

/** A refusal that names the field it is about. */
function fieldError(field: string, problem: string): ValidationError {
  return new ValidationError(`${field}: ${problem}`);
}

function readPiasters(
  body: Record<string, unknown>,
  field: string,
  required: boolean,
): number | undefined {
  const value = body[field];
  if (value === undefined) {
    if (required) {
      throw fieldError(
        field,
        'what this variant sells for, in whole piasters (the till charges the variant, not the product)',
      );
    }
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw fieldError(field, 'a whole number of piasters, zero or more');
  }
  return value;
}

/**
 * The axes a shop sells one item on: size and colour for clothing, storage and
 * colour for a phone, weight for a bakery.
 *
 * Held as a free map of names to values because each trade has its own axes, and a
 * model that names two of them fits clothing and refuses the next shop. What is
 * refused is a value that is not text, because a screen has to print it.
 */
function readAttributes(value: unknown): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw fieldError('attributes', 'an object of names to values, e.g. {"size":"M","colour":"blue"}');
  }
  const out: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(value as Record<string, unknown>)) {
    const name = rawName.trim();
    if (!name) throw fieldError('attributes', 'every attribute needs a name');
    if (typeof rawValue !== 'string') {
      throw fieldError(`attributes.${name}`, 'a text value, e.g. "M"');
    }
    out[name] = rawValue;
  }
  return out;
}

function readSku(body: Record<string, unknown>): string {
  const value = body.sku;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw fieldError('sku', 'the code this variant is sold and counted by, e.g. SHIRT-M-BLUE');
  }
  return value.trim();
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.view');

    const { id } = await context.params;

    const companyId = getCompanyId(request);

    const db = await getMongoDb();
    const docs = await db.collection<any>('product_variants')
      .find({ product_id: id, is_deleted: { $ne: true } })
      .toArray();

    const variants = docs.map((v: any) => ({
      id: String(v._id),
      productId: id,
      companyId,
      sku: v.sku,
      barcode: v.barcode ?? null,
      name: v.name ?? null,
      pricePiasters: v.price_piasters ?? 0,
      costPiasters: v.cost_piasters ?? 0,
      additionalPricePiasters: v.additional_price_piasters ?? 0,
      attributesJson: v.attributes_json ?? {},
      isDeleted: v.is_deleted ?? false,
    }));

    return NextResponse.json({ success: true, data: { items: variants, total: variants.length } });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.create');

    const { id } = await context.params;

    const companyId = getCompanyId(request);

    const payload = (await request.json()) as Record<string, unknown>;

    // The route used to read sku and barcode and nothing else, while the use case
    // accepted attributes: a size or a colour was dropped on the floor, and every
    // variant was created at a price of zero. Both are carried now, and the price
    // is required, because a variant is what the till charges for.
    const sku = readSku(payload);
    const pricePiasters = readPiasters(payload, 'pricePiasters', true);
    const costPiasters = readPiasters(payload, 'costPiasters', false);
    const attributes = readAttributes(payload.attributes);

    const useCase = new AddVariantUseCase(new MongoProductRepository());
    const variant = await useCase.execute({
      companyId,
      productId: id,
      sku,
      barcode: typeof payload.barcode === 'string' ? payload.barcode : null,
      pricePiasters,
      costPiasters,
      attributes,
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          id: variant.id,
          sku: variant.sku,
          pricePiasters: variant.pricePiasters,
          costPiasters: variant.costPiasters,
          attributesJson: variant.attributesJson,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

/**
 * Corrects a variant that already exists: its price, its cost, its size or colour.
 *
 * The variant is named in the body because the route is the product's variant list.
 * Without this a variant could be created but never re-priced, so a mistyped price
 * on a size could only be fixed by creating another product.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.edit');

    const { id } = await context.params;
    const companyId = getCompanyId(request);
    const payload = (await request.json()) as Record<string, unknown>;

    const variantId = payload.variantId;
    if (typeof variantId !== 'string' || variantId.trim().length === 0) {
      throw fieldError('variantId', 'the id of the variant to change, as the variant list returns it');
    }

    const pricePiasters = readPiasters(payload, 'pricePiasters', false);
    const costPiasters = readPiasters(payload, 'costPiasters', false);
    const attributes = readAttributes(payload.attributes);

    if (pricePiasters === undefined && costPiasters === undefined && attributes === undefined) {
      throw fieldError(
        'body',
        'nothing to change: send pricePiasters, costPiasters or attributes',
      );
    }

    const useCase = new UpdateVariantUseCase(new MongoProductRepository());
    const variant = await useCase.execute({
      companyId,
      productId: id,
      variantId: variantId.trim(),
      pricePiasters,
      costPiasters,
      attributes,
    });

    return NextResponse.json({
      success: true,
      data: {
        id: variant.id,
        sku: variant.sku,
        pricePiasters: variant.pricePiasters,
        costPiasters: variant.costPiasters,
        attributesJson: variant.attributesJson,
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
