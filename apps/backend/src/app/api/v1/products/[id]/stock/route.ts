import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../../lib/auth';
import { getMongoDb } from '../../../../../../lib/cloud-db';
import { handleApiError } from '../../../../../../lib/errors';

/**
 * Stock for one product, as the caller's company sees it.
 *
 * The tenant boundary is the first $match of the pipeline, and it is the reason
 * this route reads the product's variants first: `stock_movement_events` is
 * tenant-owned, so a query that starts from a variant id alone reaches every
 * tenant that ever moved that variant. The variant id also used to be
 * interpolated into a `$regex`, which made the id optional - a path segment of
 * ".*" matched the whole collection - so the ids are now a literal `$in` list
 * resolved through the product record.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await context.params;

    const companyId = getCompanyId(request);

    const db = await getMongoDb();

    // The product's variants, resolved inside the tenant. An empty list means
    // this company has no such product, which is an empty answer, not a query
    // over everyone's movements.
    const variantDocs = await db
      .collection('product_variants')
      .find(
        { company_id: companyId, product_id: id, is_deleted: { $ne: true } },
        { projection: { _id: 1 } },
      )
      .toArray();

    const variantIds = variantDocs.map((doc: { _id: unknown }) => doc._id);

    if (variantIds.length === 0) {
      return NextResponse.json(
        { success: true, data: { productId: id, companyId, items: [] } },
        { status: 200 },
      );
    }

    const pipeline = [
      {
        $match: {
          company_id: companyId,
          product_variant_id: { $in: variantIds },
        },
      },
      {
        $group: {
          _id: { warehouseId: '$warehouse_id', variantId: '$product_variant_id' },
          totalDelta: { $sum: '$quantity_delta' },
        },
      },
      {
        $project: {
          _id: 0,
          warehouseId: '$_id.warehouseId',
          variantId: '$_id.variantId',
          quantity: '$totalDelta',
        },
      },
    ];

    const stockItems = await db.collection('stock_movement_events').aggregate(pipeline).toArray();

    return NextResponse.json(
      {
        success: true,
        data: {
          productId: id,
          companyId,
          items: stockItems.length > 0 ? stockItems : [],
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
