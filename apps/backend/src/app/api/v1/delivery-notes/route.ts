import { NextRequest, NextResponse } from 'next/server';
import { DeliveryNote } from '@packages/domain-sales';
import { MongoDeliveryNoteRepository } from '@packages/infrastructure-mongodb';
import { getCompanyId } from '../../../../lib/auth';
import { assertSalesPermission } from '../../../../lib/sales-permissions';
import { handleApiError, ValidationError } from '../../../../lib/errors';

/**
 * POST /api/v1/delivery-notes — the paper for goods that leave before the invoice.
 *
 * A note is created as a draft and moves nothing. Issuing it is the route that
 * moves stock and posts the cost; this one records what is going on the van.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSalesPermission(request, 'sales.create');

    const body = (await request.json()) as {
      branchId?: string;
      warehouseId?: string;
      customerId?: string;
      noteNumber?: string;
      lines?: { productId?: string; productVariantId?: string; quantity?: number; unitPricePiasters?: number }[];
    };

    if (!body.branchId || !body.warehouseId || !body.customerId || !body.noteNumber) {
      throw new ValidationError('A delivery note needs a branch, a warehouse, a customer and its own number');
    }
    if (!Array.isArray(body.lines) || body.lines.length === 0) {
      throw new ValidationError('A delivery note needs at least one line');
    }

    const note = DeliveryNote.create({
      companyId: getCompanyId(request),
      branchId: body.branchId,
      warehouseId: body.warehouseId,
      customerId: body.customerId,
      noteNumber: body.noteNumber,
      lines: body.lines.map((line, index) => {
        if (!line.productId || !line.productVariantId) {
          throw new ValidationError(`lines.${index}: a line names a product and a variant`);
        }
        if (typeof line.quantity !== 'number' || line.quantity <= 0) {
          throw new ValidationError(`lines.${index}.quantity: must be a positive number`);
        }
        if (typeof line.unitPricePiasters !== 'number' || line.unitPricePiasters < 0) {
          throw new ValidationError(`lines.${index}.unitPricePiasters: must be zero or more`);
        }
        return {
          productId: line.productId,
          productVariantId: line.productVariantId,
          quantity: line.quantity,
          unitPricePiasters: line.unitPricePiasters,
        };
      }),
    });

    await new MongoDeliveryNoteRepository().save(note);
    return NextResponse.json({ success: true, data: note }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
